import * as DateTime from "effect/DateTime";

export const QUIZ_CARD_TOOL_NAME = "quiz_card" as const;
export const QUESTION_CARD_TOOL_NAME = "question_card" as const;
export const MIN_CARD_REPLY_CHARS = 250;

export type CardPurpose = "opening-check" | "explain-back";

// Phrases that point at teaching earlier in this turn; refused when nothing visible was taught yet.
const POINTS_BACK =
  /\bI (?:just|already) (?:gave|defined|showed|explained|described|covered)\b|\b(?:defined|given|shown|explained|covered) (?:just )?above\b/iu;

// Walk r25: "a step the text doesn't do" alone read as "hold a step back" and gave untaught cards.
const STATED_ABOVE =
  "The answer is stated just above, so it can be copied. Ask about the taught idea on a changed case (other numbers or another situation) whose answer isn't written above. Use only steps the visible text has taught; don't hold one back to make the card new.";

// Walk r22: a card lead must not hand the learner its solving steps.
const CARD_LEAD_STEPS =
  /\byou(?:['’]ll| will)?(?: also)? need (?:(?:\d+|one|two|three|a few|one more|an extra) steps?\b|both\b|everything\b|to (?:combine|choose|pick|split|work out which|figure out which)\b|the [^.!?]{1,60}? first\b)|\bto answer\b[^.!?]{0,20}\byou(?:['’]ll| will)? need\b|(?:^|[.!?:]\s+)first,? (?:decide|work out|find|figure out|check|compute|calculate|split|pick)\b|(?:^|[.!?:]\s+)(?:work out|find|figure out|compute|calculate|decide)\b[^.!?]*\bthen\b|\bfirst (?:decide|work out|find|figure out|check|compute|calculate|split|pick)\b[^.!?]*\bthen\b|\b(?:one|an?) (?:more|extra) steps?\b|\b(?:work|do|solve|answer) (?:it|this(?: one)?) the same way\b/iu;

export function cardReplyProblem(input: {
  readonly reply: string;
  readonly source?: string;
  /** The just-answered quiz card's revealed explanation and wrong ideas: checked for copies only. */
  readonly answeredFeedback?: string;
  readonly purpose?: CardPurpose | undefined;
  readonly shownBefore: number;
  readonly shownText?: string;
  /** The last few shown tutor messages before the learner's last message. */
  readonly recentText?: string;
  readonly number?: { readonly answer: number; readonly tolerance: number; readonly unit?: string };
  /** The lesson's visible text before the learner's last message. */
  readonly earlierText?: string;
  readonly answeredCard?: boolean;
  /** The learner's last message, used to catch unanswered free questions. */
  readonly lastMessage?: string | undefined;
  /** Whether any visible tutor text answered the learner since that message. */
  readonly visibleSinceLastUser?: boolean | undefined;
  readonly cardGraded?: boolean;
  readonly visibleSinceAnswer?: boolean;
  readonly verdict?: string | undefined;
  readonly previousText?: string | undefined;
  readonly unknownNumber?: { readonly answer: number; readonly tolerance: number };
  /** What would give the card away (`lessonCardAnswers`); a quiz's right option comes first. */
  readonly answers?: ReadonlyArray<string>;
  readonly quiz?: { readonly question: string; readonly wrongOptions: ReadonlyArray<string> };
  readonly question?: string;
  readonly terms?: ReadonlyArray<CardTerm>;
  /** A blank card's accepted answers: checked at any length, unlike short quiz options. */
  readonly blankAnswers?: ReadonlyArray<string>;
  /** Hidden grading points for an open-text card. */
  readonly keyPoints?: ReadonlyArray<string>;
  /** An open-text question card, with no structured answer. */
  readonly freeTextCard?: boolean;
  /** The learner's last message answered an explain-back card and nothing was saved since. */
  readonly checksExplainBack?: boolean;
  /** The learner's last message answered the opening check. */
  readonly afterOpeningCheck?: boolean;
  /** The card's own worked explanation, shown once the learner answers. */
  readonly explanation?: string | undefined;
}): string | undefined {
  // Explained cards already show their why, so a required why only repeats it (APP-190/196).
  const cardExplained = Boolean(input.answeredFeedback?.trim());
  if (input.answeredCard && !input.visibleSinceAnswer && !input.verdict?.trim() && !cardExplained) {
    if (input.cardGraded)
      return "The card already shows right or wrong. In verdict, explain why in a line or two without repeating the grade or the wrong idea, then call the card again.";
    return "The learner's last message answered a card, and no verdict on it is visible; they never see your thinking. Put your verdict on that answer (right or wrong, and why, in a line or two) in verdict, then call the card again.";
  }
  if (
    !input.answeredCard &&
    input.purpose !== "opening-check" &&
    input.visibleSinceLastUser === false &&
    !input.verdict?.trim() &&
    /[?？؟]/u.test((input.lastMessage ?? "").replace(/(?:https?:\/\/|www\.)\S+/giu, ""))
  ) {
    const message = (input.lastMessage ?? "").slice(0, 120);
    return `Their last message asks something ("${message}"), and nothing visible has answered it yet: they never see your thinking, and a card's lead doesn't answer it. Answer it first in visible text with send_to_user, then call the card again only if a card is still due.`;
  }
  // Opus at Extra High planned the first teaching in thinking and posted only a picture and a card (walk r19b).
  // With the verdict in its own field, the first visible message is teaching, not the verdict.
  const taught = input.verdict?.trim()
    ? Math.max(input.shownBefore, (input.shownText ?? "").trim().length)
    : input.shownBefore;
  if (input.afterOpeningCheck && input.purpose === undefined && taught < MIN_CARD_REPLY_CHARS)
    return `This is the first card after their opening answer, and since it they have seen ${taught === 0 ? "none" : `only ${taught} characters`} of your teaching: your verdict and this card's reply don't count, text written before a tool call may reach them only as a one-line summary, and they never see your thinking. First send the teaching with send_to_user: the idea in plain words, each term and symbol this card uses, and any formula with every symbol explained; a picture's labels don't teach on their own. Then call the card again.`;
  if (input.unknownNumber !== undefined) {
    const numbers =
      `${input.reply}\n${input.visibleSinceAnswer ? "" : (input.verdict ?? "")}\n${input.shownText ?? ""}`
        .replace(/[−–]/gu, "-")
        .replace(/(?<=\d)(?:,|\{,\})(?=\d{3}\b)/gu, "")
        .match(/-?(?:\d+(?:\.\d*)?|\.\d+)/gu)
        ?.map(Number) ?? [];
    const tolerance = Math.max(input.unknownNumber.tolerance, 1e-9);
    if (!numbers.some((number) => Math.abs(number - input.unknownNumber!.answer) <= tolerance)) {
      return `After "I don't know", work that card's own answer out step by step in visible text${input.visibleSinceAnswer ? "" : " or verdict"} first, ending with its result as a plain decimal (like 1500 or 0.94), before showing a new card.`;
    }
  }
  if (input.purpose === undefined && input.shownBefore === 0 && POINTS_BACK.test(input.reply))
    return "Your reply points back to something, but nothing has been taught visibly since the learner's last message, and they never see your thinking or tool output. Write those facts out in reply, defining each term, then call the card again.";
  const answers = input.answers ?? [];
  const lead = `${input.verdict ?? ""}\n${input.reply}`;
  const shown = `${lead}\n${input.source ?? ""}\n${input.answeredFeedback ?? ""}\n${input.shownText ?? ""}`;
  const shownFormula = keyPointFormula(shown, input.question ?? "", input.keyPoints ?? []);
  if (shownFormula !== undefined)
    return `The text above this card shows its answer ("${shownFormula}" is in your keyPoints), so it can be copied. Take it out; don't include a format example. If the learner needs to know how to type maths, say it in plain text, with * for times, / for divided by and ^ for powers. Then call the card again.`;
  // The lead only: text already sent can't be dropped.
  const formatExample = keyPointFormatExample(lead, input.question ?? "", input.keyPoints ?? []);
  if (formatExample !== undefined)
    return `The format example "${formatExample}" shows the answer's shape. Drop it; if the learner needs to know how to type maths, say it in plain text, with * for times, / for divided by and ^ for powers. Then call the card again.`;
  // Walks r26 and r27 forces card 5: "tilt the ramp steeper…, what happens…" before any text said how
  // tilt changes the split. Opening checks and explain-backs probe on purpose.
  if (
    input.purpose === undefined &&
    input.quiz !== undefined &&
    /\b(?:what happens|how does|how do|what has happened)\b/iu.test(input.question ?? "") &&
    /\b(?:steeper|tilt(?:s|ed|ing)?|increas\w*|decreas\w*|rais(?:e|es|ed|ing)|grows?|shrinks?|bigger|smaller|larger|higher)\b/iu.test(
      input.question ?? "",
    ) &&
    !/\b(?:predict|guess)/iu.test(lead) &&
    !/\b(?:as|when|if)\b[^.!?\n]{0,180}\b(?:grows?|shrinks?|increases?|decreases?|rises?|falls?|climbs?|drops?|higher|lower|bigger|smaller)\b|\b(?:grows?|shrinks?|increases?|decreases?|rises?|falls?|climbs?|drops?|higher|lower|bigger|smaller)\b[^.!?\n]{0,180}\b(?:as|when|if|angle|tilt|steep|theta|temperature)\b/iu.test(
      `${input.earlierText ?? ""}\n${input.shownText ?? ""}`,
    )
  )
    return "This prediction card asks how a quantity changes, but no visible text has taught that change. Teach the direction first, or say clearly that the learner should predict or guess, then call the card again.";
  // Walk r27 math card 7 re-described the symptom bullet just above ("…stray symbols…: T is too high").
  if (
    input.purpose === undefined &&
    input.quiz !== undefined &&
    /\b(?:which|what)\s+(?:change|option|choice)\b/iu.test(input.question ?? "")
  ) {
    const wanted = new Set(coverageTokens(input.question ?? ""));
    const copiedConclusion = (input.shownText ?? "").split(/\n+/u).find((line) => {
      if (
        !/^\s*>?\s*[-•]/u.test(line) ||
        !/\b(?:too high|too low|best|change|wrong|right)\b/iu.test(line)
      )
        return false;
      return coverageTokens(line).filter((token) => wanted.has(token)).length >= 5;
    });
    if (copiedConclusion !== undefined)
      return "The question restates a conclusion from the bullet immediately above, so the learner can copy it. Ask a fresh changed case whose answer the visible text does not state, using only steps already taught.";
  }
  if (
    input.checksExplainBack &&
    input.number === undefined &&
    (input.blankAnswers?.length ?? 0) === 0
  )
    return "Their last answer was an explain-back you didn't save, so this card checks your correction, which is printed right above it; a free-text answer or a quiz pick can be matched against it. Check it with a question_card with number or blanks on a new case (other numbers or another situation) whose answer isn't printed above, using only steps already taught. If their explanation was right, save it with knowledge_map_mark_done first.";
  // A number may come from the message before the learner's answer; a named idea only from this turn.
  const answerAppears = answers.some((answer) =>
    /\d/u.test(answer)
      ? numericAnswerAppears(shown, input.previousText, answer)
      : (answer.trim().split(/\s+/u).length >= 3 || input.blankAnswers?.includes(answer)) &&
        statesAnswer(shown, answer),
  );
  if (answerAppears || answers.some((answer) => answerIsRestated(shown, answer)))
    return input.purpose === "explain-back"
      ? "What this explain-back asks for is already on screen above it. Ask for it on a fresh screen (a later turn), or check one new case first."
      : STATED_ABOVE;
  // Walk r21 forces: the points sat in the previous card's lead, before the learner's last answer.
  const recent = `${shown}\n${input.recentText ?? ""}`;
  if (
    input.purpose === "explain-back" &&
    input.keyPoints?.some((point) => keyPointRestated(recent, point))
  )
    return "What this explain-back asks for is in the last few messages above it, so the learner can copy it. Check the idea now with a question_card with number or blanks on a new case, and ask for the explanation again later, after other work.";
  if (input.quiz !== undefined && answers[0] !== undefined) {
    const pair = (option: string) => {
      const parts = option.split(/;|, (?=\p{L})/u);
      return parts.length === 2 && parts.every((part) => /\d/u.test(part));
    };
    if (
      pair(answers[0]) &&
      input.quiz.wrongOptions.some(pair) &&
      [...answers[0].matchAll(/-?(?:\d+(?:\.\d*)?|\.\d+)/gu)].every(([number]) =>
        numericAnswerAppears(shown, input.previousText, number),
      )
    )
      return "This quiz only asks which case gets which outcome, and the text above states each outcome. Ask about one case whose outcome the text doesn't state, worked out with steps already taught.";
    if (leadPicksOption(shown, input.quiz.question, answers[0], input.quiz.wrongOptions))
      return "The text right above this card points to its right option and to none of the others, so it can be picked by matching words. Teach the idea without pointing at one option, or ask about a changed case whose answer the text doesn't state, using only steps already taught.";
  }
  // A symbol taught only in a picture's labels (walk r19 forces μ). Ω has a built-in gloss; μF is
  // micro. Wrong options may name symbols the lesson never used.
  const seenText = [
    input.earlierText,
    input.shownText,
    input.answeredFeedback,
    lead,
    ...(input.terms ?? []).map((term) => term.term),
  ].join("\n");
  const seenGreek = asRead(seenText);
  const untaught = [
    ...new Set(
      asRead(
        withoutCodeOrTags(`${input.question ?? ""}\n${input.quiz === undefined ? "" : answers[0]}`),
      )
        .replace(/μ(?=[A-Za-zΩ])/gu, "")
        .match(/[α-ωΑ-Ω]/gu)
        ?.filter((letter) => letter !== "Ω" && !seenGreek.includes(letter)),
    ),
  ];
  if (untaught.length > 0)
    return `This card uses ${untaught.join(", ")}, which no visible text has shown the learner yet (a picture's labels and your thinking don't count). Say what each stands for in reply, or list it in terms with its meaning, then call the card again.`;
  // Walk r22 forces card 6: the explanation took a square root the lesson never showed. The opening
  // check probes what the learner already knows, so it may use any step.
  // keyPoints and quiz options are prose ("isolating the return", "factored in") unless they work maths.
  const worked = [
    input.explanation,
    ...[...(input.keyPoints ?? []), input.quiz === undefined ? "" : answers[0]].filter((text) =>
      text?.includes("="),
    ),
  ].join("\n");
  const operation = OPERATIONS.find(
    ({ written, seen = written, implied }) =>
      (written.test(worked) || implied?.(worked) === true) && !seen.test(seenText),
  );
  if (operation !== undefined && input.purpose !== "opening-check")
    return `This card's explanation uses ${operation.name}, which no visible text has taught the learner yet (a picture's labels and your thinking don't count). Teach that step in words, in reply or with send_to_user, then call the card again.`;
  // Walks r18, r25 and r26 forces: only F_net = m a was shown, and the card's own box divided by m.
  const divided =
    input.purpose === "opening-check" || REARRANGING_SHOWN.test(seenText)
      ? undefined
      : divisionFromProduct(worked, seenText);
  if (divided !== undefined)
    return `This card's explanation gets ${divided.unknown} by dividing (${divided.step.trim()}), but the visible text shows ${divided.unknown} only inside ${divided.product}. Show just that step where the learner sees it (like ${divided.unknown} = ${divided.top}/${divided.bottom}, without restating ${divided.product}), in reply or with send_to_user, then call the card again.`;
  // Walk r25 cw2: "This is called regression to the mean." named an idea only the explanation taught.
  const named = NAMED_IDEA.exec(input.explanation ?? "")?.[2]?.trim();
  if (
    named !== undefined &&
    input.purpose !== "opening-check" &&
    !seenText.toLowerCase().includes(named.replace(/^(?:a|an|the)\s+/iu, "").toLowerCase())
  )
    return `This card's explanation names "${named}", an idea no visible text has taught the learner yet (a picture's labels and your thinking don't count). Teach it in words first, in reply or with send_to_user, then call the card again.`;
  if (input.purpose !== undefined) return undefined;
  const leadSteps = CARD_LEAD_STEPS.exec(input.reply);
  if (leadSteps !== null)
    return `This reply tells the learner how to work this case ("${leadSteps[0].replace(/^[.!?:\s]+/u, "")}"), so a right answer shows only that they followed it. Teach why the idea holds and what each quantity means, but don't list the steps that solve it or their order; give the case's facts and what to find, then call the card again.`;
  if (input.number !== undefined) {
    const copied = shownNumberGradedRight(
      shown,
      input.previousText,
      input.number.answer,
      input.number.tolerance,
      `${input.number.unit ?? ""} ${input.question ?? ""}`,
    );
    if (copied?.stated) return STATED_ABOVE;
    if (copied !== undefined)
      return `The text above shows ${copied.written}, which this card's tolerance (±${input.number.tolerance}) grades right, so it can be copied. Set tolerance below ${Number(copied.gap.toPrecision(2))} (still wide enough for rounding), then call the card again.`;
    const shownEquations = new Set(
      generalEquations(`${input.shownText ?? ""}\n${input.earlierText ?? ""}`),
    );
    if (generalEquations(input.reply).some((equation) => shownEquations.has(equation)))
      return "This number card's reply restates a formula the learner has already seen, so the card is plug-in arithmetic. Leave the formula where you taught it, ask a case that needs a step it doesn't give (combine it with an earlier idea, or run it backwards), and give only the new case's facts in reply.";
    const earlierEquations = new Set(generalEquations(input.earlierText ?? ""));
    if (
      generalEquations(`${input.verdict ?? ""}\n${input.shownText ?? ""}`).some((equation) =>
        earlierEquations.has(equation),
      )
    )
      return "The learner has the formula restated right above, so a number card now is plug-in arithmetic. This turn, check the idea with a quiz_card on when or why it applies (or a question_card with blanks), without restating it. Next time, don't restate formulas already taught.";
  }
  if (input.shownBefore + input.reply.trim().length >= MIN_CARD_REPLY_CHARS) return undefined;
  return `The learner sees only real message text and this reply; thinking, plans, and anything you wrote while thinking are summarized away and never shown. ${input.visibleSinceAnswer ? "If your text above already gave your verdict on their answer, don't repeat it; if not, give it as visible text before the card." : cardExplained ? "The card already shows right or wrong, its explanation and the wrong idea; don't repeat them." : input.cardGraded ? "The card already shows right or wrong; start with why without repeating the grade or the wrong idea." : "Give any verdict as visible text before the card."} This card was refused because too little visible text since their last answer teaches or sets it up (the verdict doesn't count). If your earlier visible words already taught the idea, don't restate it: in reply, set up the new case in at least ${MIN_CARD_REPLY_CHARS - input.shownBefore} characters (the situation, what is given, how it differs from the last one), with no formula or solving steps. If it was taught only in a picture or your thinking, or not at all, teach it in words (any formula with each symbol explained) and why it holds, without working this case. Then call the card again. If this card is the opening check or an explain-back request, set purpose instead.`;
}

const REARRANGING_SHOWN =
  /rearrang|both sides|\bundo|subtract[^\n]{0,35}?then divide|divide[^\n]{0,35}?then subtract/iu;

// Each matches the operation's symbol and its name, so either form counts as shown. Prose like "the
// run log (…)" isn't a logarithm in an explanation, but any log or ln in earlier text counts as shown.
const OPERATIONS: ReadonlyArray<{
  name: string;
  written: RegExp;
  seen?: RegExp;
  implied?: (explanation: string) => boolean;
}> = [
  {
    name: "a square root (√)",
    written: /√|sqrt(?![A-Za-z])|square[- ]roots?/iu,
    implied: takesSquareRoot,
  },
  {
    name: "a logarithm (ln or log)",
    written: /\\(?:ln|log)(?![A-Za-z])|(?<![A-Za-z])(?:ln|log)\(|logarithm|natural log/iu,
    seen: /(?<![A-Za-z])(?:ln|log)(?![A-Za-z])|logarithm/iu,
  },
  {
    name: "an inverse trig function (like sin⁻¹)",
    written:
      /arc(?:sin|cos|tan)|(?:sin|cos|tan)\s*(?:⁻¹|\^\s*\{?\s*[-−]\s*1\s*\}?)|inverse (?:sine|cosine|tangent)/iu,
  },
  { name: "an integral (∫)", written: /∫|\\int(?![A-Za-z])|integral (?:of|from)|integrat/iu },
  // Walk r23 phys: "dx/dt = 2t - 6" after text that only defined the derivative (card 9), a
  // factored quadratic (card 5), and cw2's "working backwards" (card 6).
  {
    name: "a derivative rule (like the power rule)",
    written:
      /(?:\bd[a-z]?\s*\/\s*d[a-z]\b|\\[dt]?frac\{d[a-z]?\}\{d[a-z]\})\s*(?:\([^()=]*\))?\s*=|differentiat|power rule/iu,
    seen: /power rule|\bn\s*(?:\\[,;]|\\cdot|[·*×])?\s*[a-z]\s*\^\s*[({]?\s*n\s*[-−]\s*1|(?:derivative of|\bd\s*\/\s*d[a-z]\b|\\[dt]?frac\{d\}\{d[a-z]\})[^\n]{0,30}?[\^²³]/iu,
  },
  {
    name: "factoring a quadratic",
    written:
      /\bfactori[sz](?:e|es|ed|ing)\b|\bfactoring\b(?!\s+in\b)|\b[a-z]\s*(?:\^\s*\{?2\}?|²)[^=\n]{0,40}=\s*\([^()]+[-+−][^()]+\)\s*\([^()]+[-+−][^()]+\)/iu,
    seen: /factor(?:i[sz]|ing|ed)|quadratic formula|\([^()]+[-+−][^()]+\)\s*\([^()]+[-+−][^()]+\)/iu,
  },
  {
    name: "solving for an unknown by rearranging",
    written:
      /work(?:ing)? backwards|\bsolv(?:e|ing)\b[^\n.]{0,30}?\bfor\s+\$?[A-Za-z](?![\w-])|rearrang|\b(?:divid|multipl|subtract|add|cancel)\w*[^.\n]{0,40}\bboth sides\b|\bboth sides\b[^.\n]{0,30}\b(?:by|cancel)/iu,
    seen: REARRANGING_SHOWN,
  },
  // Walk r25: forces' "90° - 25° = 65°" and math's softmax "top and bottom … it cancels".
  {
    name: "subtracting an angle from 90° (complementary angles)",
    written:
      /(?<![\d.])90\s*(?:(?:°|\^\s*\{?\\circ\}?)\s*[-−–]|[-−–]\s*(?:\d+(?:\.\d+)?\s*(?:°|\^\s*\{?\\circ\}?)|\\(?:theta|alpha|beta|phi)\b|[θαβφ]))/u,
    seen: /(?<![\d.])90\s*(?:°|\^\s*\{?\\circ\}?)?\s*(?:[-−–]|minus\b)|complementar|\b(?:add|sum)s? (?:up )?to 90/iu,
  },
  {
    name: "cancelling a common factor from a fraction's top and bottom",
    written:
      /\b(?:top and bottom|numerator and denominator)\b[^.!?;\n]{0,100}\bcancel|\bcancel[^.!?;\n]{0,100}\b(?:top and bottom|numerator and denominator)\b/iu,
    seen: /cancel|top and bottom|numerator and denominator/iu,
  },
];

// "This is called by the grader" or "… called once per step" names no idea.
const NAMED_IDEA =
  /\b(?:this is (?:called|known as)|that(?:['’]s| is) called)\s+(\*\*)?(?!(?:\w+ly|whenever|during|inside|within|via|per|through|first|later|again|here|there|only|for|by|from|when|once|twice|each|every|on|in|at|with|after|before)\b)([^\s.,;:)*]+(?: [^\s.,;:)*]+){0,5}?)\1?(?=[ \t]*(?:[.,;:)\n]|$))/iu;

// "a² = 36, and a = 6" takes a square root without writing one (walk r22 forces card 6).
function takesSquareRoot(explanation: string) {
  const text = explanation.replace(/\^\{?2\}?/gu, "²").replace(/[$\\{}]/gu, " ");
  return [...text.matchAll(/(?<![\p{L}\d])(\p{L}[\p{L}_]*)\s*²\s*=/gu)].some((square) => {
    const after = text.slice(square.index);
    const numbers = [...after.matchAll(/\d+(?:\.\d+)?/gu)].map(([n]) => Number(n));
    const roots = after.matchAll(
      new RegExp(`(?<![\\p{L}\\d_])${square[1]}\\s*[=≈]\\s*(\\d+(?:\\.\\d+)?)`, "gu"),
    );
    return [...roots].some(([, root]) => {
      const r = Number(root);
      return numbers.some((n) => n !== r && Math.abs(n - r * r) <= 0.01 * r * r);
    });
  });
}

const SYMBOL = String.raw`\p{L}(?:_[\p{L}\d]+)?`;
const TERM = String.raw`(?:${SYMBOL}|\d+(?:\.\d+)?|\([^()\n]{1,40}\))`;
// F_{\text{net}} = m\,a reads as "F_net = m a"; ÷ and \frac read as /.
const asDivisions = (text: string) =>
  asRead(text.replace(/\\(?:text|mathrm)\s*\{([^{}]*)\}/gu, "$1"))
    .replace(/\\[td]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/gu, "$1/$2")
    .replace(/\\div(?![A-Za-z])|÷/gu, "/")
    .replace(/\\[,;!]|\\cdot(?![A-Za-z])|[·×*]/gu, " ")
    .replace(/[${}]/gu, " ")
    .replace(/\s+(?:divided by|over)\s+/giu, " / ")
    .replace(/\bequals\b/giu, "=");

/** A symbol the explanation gets by dividing, when visible text shows it only multiplied. */
function divisionFromProduct(worked: string, seen: string) {
  const shown = asDivisions(seen);
  for (const [step, unknown] of asDivisions(worked).matchAll(
    new RegExp(`(?<![\\p{L}\\d_\\\\])(${SYMBOL})\\s*[=≈]\\s*${TERM}\\s*/\\s*${TERM}`, "gu"),
  )) {
    if (new RegExp(`(?<![\\p{L}\\d_\\\\])${unknown}\\s*[=≈]\\s*${TERM}\\s*/`, "u").test(shown))
      continue;
    const products = [
      ...shown.matchAll(
        new RegExp(
          `(?<![\\p{L}\\d_])(${SYMBOL})\\s*=\\s*(?:(${SYMBOL})\\s*${unknown}|${unknown}\\s*(${SYMBOL}))(?![\\p{L}\\d_])`,
          "gu",
        ),
      ),
    ].map((match) => ({ product: match[0], top: match[1]!, bottom: (match[2] ?? match[3])! }));
    // m in both W = m g and F_net = m a: which one the division undoes can't be told.
    if (new Set(products.map(({ top, bottom }) => `${top}/${bottom}`)).size === 1)
      return { step, unknown: unknown!, ...products[0]! };
  }
  return undefined;
}

const CLAIM_WORD = /\b(?:never|nothing|none|only|always)\b/iu;
const CITED_PATH = /(?<![\w.-])\/?(?:[\w.-]+\/)*[\w-][\w.-]*\.[a-z][a-z\d]{1,4}(?![\w/-])/giu;

/** Files cited by text that claims never, nothing, none, only or always. */
export const claimCitedPaths = (text: string, sources: ReadonlyArray<string> = []) =>
  CLAIM_WORD.test(text) ? (`${text}\n${sources.join("\n")}`.match(CITED_PATH) ?? []) : [];

const PARTIAL_READ =
  /\bsed\s+-n\s+['"]?\d+\s*,\s*\d+p|(?<![\w./-])(?:head|tail)(?=\s)|\bawk\b.*\bNR\b/u;

/** Each part of a shell command, and whether it reads only part of the files it names. */
export const commandReads = (command: string) =>
  command.split(/;|&&|\|\||\n/u).map((text) => ({ text, partial: PARTIAL_READ.test(text) }));

// Walk r23 cw2: "Nothing in the gate reads the prompt" cited a checklist read only to line 70.
export function partialSourceClaimProblem(
  paths: ReadonlyArray<string>,
  reads: ReadonlyArray<{ readonly text: string; readonly partial: boolean }>,
): string | undefined {
  for (const path of new Set(paths)) {
    const named = new RegExp(
      `(?<![\\w.-])${path.replace(/[./]/gu, "\\$&")}(?![\\w/-]|\\.\\w)`,
      "u",
    );
    const hits = reads.filter((read) => named.test(read.text));
    if (hits.length > 0 && hits.every((read) => read.partial))
      return `This says never, nothing, none, only or always and cites ${path}, but this thread read only part of it (${hits[0]!.text.trim().slice(0, 120)}). Read the whole file once (cat it, or Read with no offset or limit), then send again; claims citing it go through after that. If a card the learner answered rested on a claim that turns out wrong, say so in one line and void that card with card_regrade.`;
  }
  return undefined;
}

const normalizeFormula = (value: string) =>
  value
    .replace(/\\(?:left|right)\b/gu, "")
    .replace(/\\[td]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/gu, "$1/$2")
    .replace(/[−–]/gu, "-")
    .replace(/²/gu, "^2")
    .replace(/³/gu, "^3")
    .replace(/\\(?:cdot|times)\b|\\[,;:!]|[×·*]/gu, "")
    .replace(/[\s$`_{}()]/gu, "");

// A keyPoint's right-hand sides, cut before trailing prose ("for t_1 < t < t_2").
const keyPointAnswers = (keyPoints: ReadonlyArray<string>) =>
  keyPoints
    .flatMap((point) => point.split(/[=≈]/u).slice(1))
    .map((rhs) =>
      rhs.split(/[,;]|[.!?…](?=\s|$)|\b(?:for|when|where|so|and|which|because|if)\b/iu)[0]!.trim(),
    );

// Walk r23 phys card 17: the lead's plain-text format example was the keyPoint's formula.
// A formula the question itself shows is what the card asks about, not its answer.
export function keyPointFormula(
  visible: string,
  question: string,
  keyPoints: ReadonlyArray<string>,
) {
  const [shown, asked] = [normalizeFormula(visible), normalizeFormula(question)];
  return keyPointAnswers(keyPoints).find((rhs) => {
    const formula = normalizeFormula(rhs);
    return (
      formula.length >= 5 &&
      /\p{L}/u.test(formula) &&
      /[-+/^]/u.test(formula) &&
      shown.includes(formula) &&
      !asked.includes(formula)
    );
  });
}

// Walk r27 phys: renamed letters (k*(m+1)^3 for a cubed shifted bracket) still showed the answer's
// shape, so any typing format example goes: one in a code span, or one whose own sentence says how
// to type the answer. A worked example in teaching isn't a typing format.
const TYPING_FORMAT =
  /\b(?:type (?:it|them|your|the|this|each|a|an|formulas?|answers?)|typed|typing|in plain text|plain-text|written as|write it as)\b/iu;
const sentenceBefore = (text: string, index: number) => {
  const before = text.slice(0, index);
  return text.slice(
    Math.max(...[". ", "? ", "! ", "\n"].map((end) => before.lastIndexOf(end))) + 1,
  );
};
function keyPointFormatExample(
  visible: string,
  question: string,
  keyPoints: ReadonlyArray<string>,
) {
  const asked = normalizeFormula(question);
  if (
    !keyPointAnswers(keyPoints).some((answer) => /\p{L}/u.test(answer) && /[-+*/^×÷]/u.test(answer))
  )
    return undefined;
  return [
    ...visible.matchAll(
      /\b(?:e\.g\.|for example|for instance|such as)[,:]?\s*(?:`([^`\n]+)`|((?:[^)\n.!?;`]|\.(?=\d))+))/giu,
    ),
  ]
    .filter(
      (match) =>
        match[1] !== undefined ||
        TYPING_FORMAT.test(sentenceBefore(visible, match.index).slice(0, 200)),
    )
    .map((match) => (match[1] ?? match[2])!.trim())
    .find(
      (example) =>
        /[-+*/^×÷]/u.test(example) &&
        /\p{L}/u.test(example) &&
        !asked.includes(normalizeFormula(example)),
    );
}

// Walk r23 math: "…by $T`," left one $ unpaired, so the rest of the message's maths showed raw.
export function unpairedDollarProblem(text: string): string | undefined {
  const withoutCode = text.replace(
    /^(`{3,}).*\n[\s\S]*?^\1`*[ \t]*$|(?<!`)(`+)(?!`)(?:(?!\n\s*\n)[\s\S])*?(?<!`)\2(?!`)/gmu,
    (code) => " ".repeat(code.length),
  );
  const dollars = [...withoutCode.matchAll(/\\[\s\S]|\$/gu)].filter(([match]) => match === "$");
  if (dollars.length % 2 === 0) return undefined;
  const at = dollars.at(-1)!.index;
  return `This text has an unpaired $ near "${text.slice(Math.max(0, at - 20), at + 20)}", so its maths shows raw. Close it (each $…$ needs both), or write a dollar sign as \\$. Then send again.`;
}

function numericAnswerAppears(
  shown: string,
  previousText: string | undefined,
  answer: string,
): boolean {
  const number = answer.trim().replace(/[−–]/gu, "-");
  if (/^-?\d{1,2}$/u.test(number))
    return new RegExp(
      // A result: "= 2" after a computation, or "exactly 0"; not a given ($m = 2$) or 2t.
      `(?:[\\d)}][\\s*_$]*(?:=|≈|\\\\approx\\b)|\\b(?:exactly|equals|equal to)\\b)[\\s*_$]*${number}(?![\\d\\p{L}]|[.,]\\d)`,
      "iu",
    ).test(shown.replace(/[−–]/gu, "-"));
  return statesAnswer(`${shown}\n${previousText ?? ""}`, answer);
}

// A shown number the card would grade right. It states the answer when it matches to its own last
// digit; otherwise the tolerance is too loose (walk r24 forces: g = 9.8 on a 10.05 ± 0.3 card).
function shownNumberGradedRight(
  shown: string,
  previousText: string | undefined,
  answer: number,
  tolerance: number,
  /** The card's unit and question: a percent written there makes shown percents count. */
  asked: string,
): { written: string; gap: number; stated: boolean } | undefined {
  const text = `${shown}\n${previousText ?? ""}`
    .replace(/[−–]/gu, "-")
    .replace(/(?<=\d)(?:,|\{,\})(?=\d{3}\b)/gu, "");
  const percentUnit = /%|percent/iu.test(asked);
  const graded = [...text.matchAll(/-?(?:\d+\.\d+|\d{3,}|\.\d+)/gu)].flatMap((match) => {
    const written = match[0]!;
    if (!percentUnit && /^\s*\\?%/u.test(text.slice(match.index! + written.length))) return [];
    const gap = Math.abs(Number(written) - answer);
    if (gap > Math.max(tolerance, 1e-9)) return [];
    const decimalPlaces = written.includes(".") ? written.length - written.indexOf(".") - 1 : 0;
    return [{ written, gap, stated: gap <= 0.5 * 10 ** -decimalPlaces + 1e-9 }];
  });
  return graded.find((number) => number.stated) ?? graded[0];
}

// Subscripts and commands dropped, to tell a rule ($f = \mu F_N$) from a value ($R_1 = 10$).
const bareTex = (side: string) =>
  side
    .replace(/[_^](?:\{[^{}]*\}|\\[A-Za-z]+|[\p{L}\p{N}])/gu, "")
    .replace(/\\[A-Za-z]+|\\[,;! ]|[{}\s]/gu, "");
// Subscripts and function names kept, so W_∥ = W sin θ and W_⊥ = W cos θ stay apart.
const texKey = (side: string) => side.replace(/\\(?:left|right|[,;! ])|[{}\s]/gu, "");

/** TeX equations with a letter on each side and no digit on the right, keyed for comparison. */
function generalEquations(text: string): ReadonlyArray<string> {
  return [...text.matchAll(MATH)].flatMap(([span]) => {
    const math =
      span.startsWith("$$") || span.startsWith("\\") ? span.slice(2, -2) : span.slice(1, -1);
    const sides = asRead(math).split("=");
    return sides.flatMap((left, index) => {
      const right = sides[index + 1];
      if (right === undefined) return [];
      const [bareLeft, bareRight] = [bareTex(left), bareTex(right)];
      if (!/\p{L}/u.test(bareLeft) || /[0-9]/u.test(bareRight)) return [];
      // x(t) = t² is the case's own function, not a rule.
      const argument = /^\p{L}+\((\p{L})\)$/u.exec(bareLeft)?.[1];
      return (bareRight.match(/\p{L}/gu) ?? []).some((letter) => letter !== argument)
        ? [`${texKey(left)}=${texKey(right)}`]
        : [];
    });
  });
}

// A rule the reply already wrote out, restated as the card's answer (r13 cw2).
export function answerIsRestated(text: string, answer: string): boolean {
  const wanted = new Set(coverageTokens(answer));
  if (wanted.size < 4) return false;
  return text.split(/(?<=[.!?])\s+|\n{2,}/u).some((sentence) => {
    const tokens = new Set(coverageTokens(sentence));
    return [...wanted].filter((token) => tokens.has(token)).length >= 0.75 * wanted.size;
  });
}

function keyPointRestated(text: string, answer: string): boolean {
  const wanted = stems(answer);
  if (wanted.size < 4) return false;
  return text.split(/(?<=[.!?])\s+|\n/u).some((sentence) => {
    const tokens = stems(sentence);
    return [...wanted].filter((token) => tokens.has(token)).length >= 0.75 * wanted.size;
  });
}

const STOPWORDS = new Set(
  "about also after because before been could does each every from have into just less more most must only other over same should some such than that their them then there these they this those under very were what when where which while will with would your".split(
    " ",
  ),
);
// Crude word stems ("divides" meets "divide"); numbers are left to the answer check.
const stems = (text: string) =>
  new Set(
    coverageTokens(text)
      .filter((token) => !STOPWORDS.has(token) && !/\d/u.test(token))
      .map((token) => token.replace(/(?<!s)s$/u, "").slice(0, 6)),
  );

/**
 * A quiz the lead gives away by words (r13/r14 cw2, r14 math): one sentence holds the two or more
 * words only the right option has and no wrong option's own words appear, or each part of the right
 * option is stated in one sentence and no wrong option is.
 */
function leadPicksOption(
  lead: string,
  question: string,
  answer: string,
  wrongOptions: ReadonlyArray<string>,
): boolean {
  const sentences = lead.split(/(?<=[.!?])\s+|\n+/u).map(stems);
  const asked = stems(question);
  const options = [answer, ...wrongOptions];
  const ownWords = (option: string) => {
    const others = new Set(
      options.filter((other) => other !== option).flatMap((o) => [...stems(o)]),
    );
    return [...stems(option)].filter((s) => !asked.has(s) && !others.has(s));
  };
  const said = new Set(sentences.flatMap((sentence) => [...sentence]));
  const right = ownWords(answer);
  const wrong = wrongOptions.map(ownWords);
  if (
    // One own word is often a connector ("plus"); two are a real pointer.
    right.length > 1 &&
    wrong.some((words) => words.length > 0) &&
    wrong.every((words) => !words.some((s) => said.has(s))) &&
    sentences.some((sentence) => right.every((s) => sentence.has(s)))
  )
    return true;
  const parts = (option: string) =>
    option
      .split(/[,;:]|\s(?:and|but|because)\s/u)
      .map(stems)
      .filter((part) => part.size > 0);
  const stated = (option: string) =>
    parts(option).every((part) => sentences.some((s) => [...part].every((stem) => s.has(stem))));
  return (
    options.every((option) => parts(option).length > 0) &&
    stated(answer) &&
    !wrongOptions.some(stated)
  );
}

const collapse = (value: string) => value.trim().replace(/\s+/gu, " ");

// Code samples and page titles are not picture labels. Unclosed constructs run to the end so
// every pattern stays linear.
const TEX_COMMAND =
  /\\(?:frac|dfrac|sqrt|cdot|times|div|pm|approx|neq?|leq?|geq?|infty|sum|int|partial|nabla|vec|hat|bar|text|mathrm|mathbf|left|right|alpha|beta|gamma|delta|Delta|epsilon|theta|lambda|mu|pi|rho|sigma|tau|phi|psi|omega|Omega|hbar|ell|sin|cos|tan|to|rightarrow|mathbb)(?![a-z])/iu;

export function hasUnrenderedPictureMath(html: string): boolean {
  if (/<script\b/iu.test(html)) return false;
  const text = html
    .replace(/<!--[^]*?(?:-->|$)/gu, " ")
    .replace(/<(script|style|pre|code|title)\b[^]*?(?:<\/\1\s*>|$)/giu, " ")
    .replace(/<(?:"[^"]*"|'[^']*'|[^'">])*(?:>|$)/gu, " ")
    .replace(/(?<!\S)[a-z][a-z0-9+.-]{0,31}:\/\/\S*/giu, " ");
  if (TEX_COMMAND.test(text)) return true;
  if (/(?<![\p{L}\p{N}_])[a-z]_(?:[a-z0-9]{1,2}|\{[^{}]+\})(?![\p{L}\p{N}_])/iu.test(text))
    return true;
  return [...text.matchAll(/\$([^$]+)\$|\\\(([^]*?)(?:\\\)|$)|\\\[([^]*?)(?:\\\]|$)/gu)].some(
    (match) => {
      const dollar = match[1];
      if (dollar !== undefined) {
        if (/[\\_^{]/u.test(dollar)) return true;
        const startsAndEnds = /^\S(?:[^$]*\S)?$/u.test(dollar);
        // df$age, $PATH:$HOME and =B$1*$A2 are code, not maths.
        const at = match.index ?? 0;
        const [before, after] = [text[at - 1] ?? "", text[at + match[0].length] ?? ""];
        if (startsAndEnds && !/[\p{L}\p{N}_]/u.test(before + after)) return true;
      }
      return match.slice(2).some((content) => content !== undefined && /[\\_^{]/u.test(content));
    },
  );
}

// Markdown emphasis marks at word edges; `v_0`, `F_N` and `2*15` keep theirs.
const withoutEmphasis = (text: string) =>
  text.replace(/(?<![\p{L}\p{N}])[*_]+|[*_]+(?![\p{L}\p{N}])/gu, "");

/** The visible text of an HTML page: scripts, styles and tags dropped, spaces collapsed. */
export const stripHtmlText = (html: string) =>
  html
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/giu, " ")
    .replace(/<[^>]*>/gu, " ")
    .replace(/&nbsp;|&#160;/giu, " ")
    .replace(/\s+/gu, " ")
    .trim();

/** Whether `text` (HTML markup, scripts and styles ignored) states `answer` as a whole word or number. */
export function statesAnswer(text: string, answer: string): boolean {
  // Maths delimiters dropped, so "$T = 2$" and "T = 2" state the same answer.
  const wanted = collapse(withoutEmphasis(answer).replaceAll("$", "")).replace(/[−–]/gu, "-");
  if (wanted.length < 3) return false;
  const plain = withoutEmphasis(text)
    .replaceAll("$", "")
    .replace(/[−–]/gu, "-")
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/giu, " ")
    .replace(/<[^>]*>/gu, " ")
    .replace(/&nbsp;|&#160;/giu, " ");
  return new RegExp(
    `(?<![\\p{L}\\p{N}_])${wanted.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?![\\p{L}\\p{N}_])`,
    "iu",
  ).test(collapse(plain));
}

// Walk r20 forces: an explain-back was saved with no verdict, so a gap the tutor noticed went unsaid.
export const EXPLAIN_BACK_VERDICT_REQUIRED =
  "Not saved: the learner can't see your verdict on their explanation yet. First tell them, in visible text, what holds and what is missing or wrong (name any gap you noticed), then save.";

export function explainBackClaimsProblem(
  claims: ReadonlyArray<{ readonly claim: string; readonly holds: boolean }>,
): string | undefined {
  const wrong = claims.filter((claim) => !claim.holds).map((claim) => claim.claim.trim());
  return wrong.length === 0
    ? undefined
    : `Not saved: these claims don't hold: ${wrong.join("; ")}. Tell the learner plainly what is wrong, fix it briefly, and ask once more through question_card.`;
}

/**
 * Refuses saving an explain-back that follows another answered explain-back with no save and no
 * ordinary card answered between: it restates the correction just above. `items` is thread order.
 */
export function explainBackRetestProblem(
  items: ReadonlyArray<{ readonly id: string; readonly kind: "explain-back" | "card" | "save" }>,
  answeredIds: ReadonlySet<string>,
  lastAnsweredId: string | undefined,
): string | undefined {
  const at = items.findIndex((item) => item.id === lastAnsweredId);
  if (items[at]?.kind !== "explain-back") return undefined;
  const before = items
    .slice(0, at)
    .findLast((item) => item.kind === "save" || answeredIds.has(item.id));
  return before?.kind === "explain-back"
    ? "Not saved: their restatement follows your correction, so check the corrected idea with a new case (a question_card with number or blanks, applying it to a situation you haven't described) before saving."
    : undefined;
}

const plainWords = (text: string) =>
  text
    .toLocaleLowerCase()
    .replace(/['’]/gu, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * Refuses saving an explain-back answer that repeats 12+ consecutive words of the tutor text shown
 * just before it (walk r22 forces copied 33). At 10 an eval's restated 10-word rule tripped it.
 */
export function explainBackCopyProblem(answer: string, recentText: string): string | undefined {
  // The tutor quoting the learner's own words back isn't text they could copy.
  const [said, shown] = [
    plainWords(answer),
    plainWords(recentText.replace(/["“][^"”\n]*["”]/gu, "")),
  ];
  // Longest common run of words, one row of the table at a time.
  let best = { end: 0, length: 0 };
  let previous = new Array<number>(shown.length + 1).fill(0);
  for (let i = 1; i <= said.length; i++) {
    const row = new Array<number>(shown.length + 1).fill(0);
    for (let j = 1; j <= shown.length; j++) {
      if (said[i - 1] !== shown[j - 1]) continue;
      row[j] = previous[j - 1]! + 1;
      if (row[j]! > best.length) best = { end: i, length: row[j]! };
    }
    previous = row;
  }
  if (best.length < 12) return undefined;
  const run = said.slice(best.end - best.length, best.end).join(" ");
  return `Not saved: their explanation repeats your text above word for word ("${run}"), so it doesn't show they can explain it. Tell them it isn't saved yet, check the idea with a question_card with number or blanks on a new case, and ask for the explanation again later, after other work.`;
}

export interface QuestionCard {
  /** The tutor's reply to the learner's last answer, shown as its message text before the card. */
  readonly reply?: string;
  readonly question: string;
  readonly explanation?: string;
  readonly blanks?: ReadonlyArray<{ readonly answers: ReadonlyArray<string> }>;
  readonly number?: { readonly answer: number; readonly tolerance: number; readonly unit?: string };
  /** Hidden grading points for an open-text card; never rendered to the learner. */
  readonly keyPoints?: ReadonlyArray<string>;
  readonly picturesChecked?: true;
}

export type QuizLevel = "remember" | "understand" | "apply" | "analyse";

export interface QuizCard {
  readonly reply?: string;
  readonly answer: string;
  readonly explanation: string;
  readonly level: QuizLevel;
  readonly question: string;
  readonly wrongOptions: ReadonlyArray<{ readonly option: string; readonly wrongIdea: string }>;
  readonly picturesChecked?: true;
}

export type LessonCard = QuizCard | QuestionCard;

const MAX_ANSWER = 300;
const MAX_QUESTION = 2000;
export const MAX_REPLY = 3200;
const MAX_OPTION = 300;
const MAX_WRONG_IDEA = 500;
const MAX_EXPLANATION = 1500;
const MAX_CARD_EXPLANATION = 600;
const MAX_WRONG_OPTIONS = 4;
const MIN_WRONG_OPTIONS = 2;
const MAX_CARD_BYTES = 7_000;
const MAX_BLANKS = 6;
const MAX_BLANK_ANSWERS = 4;
const MAX_BLANK_ANSWER = 100;
const MAX_KEY_POINTS = 3;
const MAX_KEY_POINT = 200;
const MAX_NUMBER_UNIT = 40;
const LEVELS = new Set<QuizLevel>(["remember", "understand", "apply", "analyse"]);

const boundedString = (value: unknown, max: number) =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max
    ? value.trim()
    : undefined;

export function foldCardReply(reply: string, source: string, verdict?: string) {
  const shownReply = verdict?.trim() ? `${verdict.trim()}\n\n${reply.trim()}` : reply.trim();
  const trimmedSource = source.trim();
  return trimmedSource === "" ? shownReply : `${shownReply}\n\nSource: ${trimmedSource}`;
}

// A whole praise sentence goes: cutting only its first words left "That's the trap…", which read as
// a wrong verdict (APP-193). Praise phrases only, so "Right angles…" and "You're right that…" stay,
// and fixed words only, so "Right, and the reason is…" keeps its reason.
const APPROVAL_SENTENCE =
  /^\s*[*_~`]*(?:exactly|spot on|correct|right|yes|good|great|nice|perfect|well done|(?:exactly|absolutely|perfectly|quite) right|good (?:reasoning|thinking|work|catch)|that['’]s (?:exactly |just |absolutely )?(?:right|correct|it|the right \p{L}+)|that['’]s exactly the \p{L}+|(?:every|each) step(?: in (?:that|the|your) chain)? (?:was|is) (?:right|correct)|your (?:working|reasoning|answer|logic|method|thinking|chain) (?:is |was )?(?:exactly )?(?:right|correct|sound|spot on|holds?)(?: at every step)?)(?:,\s+(?:including\b|and that['’]s the trap\b)[^.!?\n]{0,200})?[*_~`]*[.!]+[*_~`]*(?=\s|$)/iu;

/** Remove a graded card's repeated opening verdict from tutor text. */
export function stripLeadingCardGrade(text: string) {
  let praise = APPROVAL_SENTENCE.exec(text);
  while (praise !== null && text.slice(praise[0].length).trim() !== "") {
    text = text.slice(praise[0].length).trimStart();
    praise = APPROVAL_SENTENCE.exec(text);
  }
  const match =
    /^\s*(?:[*_~`]*)(?:that['’]s\s+right|your\s+(?:working|reasoning|answer)\s+is\s+(?:exactly\s+)?(?:right|correct|spot\s+on)|(?:exactly\s+right|spot\s+on|not\s+quite|partly\s+right|right|correct|wrong|incorrect))(?:[*_~`]*)\s*(?:(?:,\s+(?:and|but)\b)|(?:[,.!?…:;—–]+|-(?=\s)))(?:[*_~`]*)\s*([\s\S]*)$/iu.exec(
      text,
    );
  const remainder = match?.[1]?.trimStart();
  if (!remainder) return text;
  return remainder.replace(
    /^(\s*(?:[*_~`]*)?)([\p{L}])/u,
    (_, prefix: string | undefined, first: string) => `${prefix ?? ""}${first.toLocaleUpperCase()}`,
  );
}

/** The reply without paragraphs the learner already sees word for word above the card. */
export function withoutShownParagraphs(reply: string, shownText: string): string {
  // Sent lesson text carries inline symbol glosses that the reply's copy of it lacks.
  const shown = collapse(
    SYMBOL_TERMS.reduce((text, { meaning }) => text.replaceAll(` (${meaning})`, ""), shownText),
  );
  const kept = reply
    .split(/\n{2,}/u)
    .filter((paragraph) => collapse(paragraph).length < 40 || !shown.includes(collapse(paragraph)));
  return kept.length === 0 ? reply : kept.join("\n\n");
}

const NEGATION = /\b(?:not|no|never)\b|n['’]t\b/iu;

/** The verdict without sentences whose coverage the learner already saw above the card. */
export function withoutShownVerdictSentences(verdict: string, shownText: string): string {
  const covers = (seen: ReadonlySet<string>, tokens: ReadonlyArray<string>) =>
    tokens.filter((token) => seen.has(token)).length >= 0.75 * tokens.length;
  const shown = new Set(coverageTokens(shownText));
  // A correction can differ from the why by its "not" alone, which coverageTokens drops.
  const shownNegations = shownText
    .split(/(?<=[.!?])\s+|\n+/u)
    .filter((sentence) => NEGATION.test(sentence))
    .map((sentence) => new Set(coverageTokens(sentence)));
  const kept = verdict.split(/(?<=[.!?])\s+/u).filter((sentence) => {
    const tokens = coverageTokens(sentence).filter(
      (token) => !/^(?:right|wrong|correct|incorrect)$/u.test(token),
    );
    if (tokens.length === 0) return false;
    return NEGATION.test(sentence)
      ? !shownNegations.some((seen) => covers(seen, tokens))
      : !covers(shown, tokens);
  });
  return kept.join(" ");
}

/** Words of 4+ letters and tokens with a digit: what replyCoverage counts. */
export const coverageTokens = (value: string) =>
  [...value.toLocaleLowerCase().matchAll(/[\p{L}\p{N}]+(?:['.][\p{L}\p{N}]+)*/gu)]
    .map(([token]) => token)
    .filter((token) => token.length >= 4 || /\d/u.test(token));

export function replyCoverage(text: string, reply: string): number {
  const replyTokens = new Set(coverageTokens(reply));
  const textTokens = coverageTokens(text);
  return (
    textTokens.filter((token) => replyTokens.has(token)).length / Math.max(1, textTokens.length)
  );
}
// Tool output metadata sent to clients is capped at 8 KB (toolOutput.ts).
const fitsCardBytes = (card: object) =>
  new TextEncoder().encode(JSON.stringify(card)).byteLength <= MAX_CARD_BYTES;

// A reply the model sent but that doesn't fit is refused, not silently dropped.
function readReply(record: Record<string, unknown>): { reply?: string } | undefined {
  if (record.reply === undefined || (typeof record.reply === "string" && !record.reply.trim()))
    return {};
  const reply = boundedString(record.reply, MAX_REPLY);
  return reply === undefined ? undefined : { reply };
}

export function readQuestionCard(value: unknown): QuestionCard | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const question = boundedString(record.question, MAX_QUESTION);
  const explanation = boundedString(record.explanation, MAX_CARD_EXPLANATION);
  const reply = readReply(record);
  if (question === undefined || reply === undefined) return undefined;
  if (Object.hasOwn(record, "explanation") && explanation === undefined) return undefined;
  const explained = explanation === undefined ? {} : { explanation };
  const hasBlanks = Object.hasOwn(record, "blanks");
  const hasNumber = Object.hasOwn(record, "number");
  const points = Array.isArray(record.keyPoints)
    ? record.keyPoints.map((point) => boundedString(point, MAX_KEY_POINT))
    : [];
  const keyPoints =
    points.length >= 1 &&
    points.length <= MAX_KEY_POINTS &&
    points.every((point): point is string => point !== undefined)
      ? points
      : undefined;
  if (record.keyPoints !== undefined && keyPoints === undefined) return undefined;
  if (hasBlanks && hasNumber) return undefined;
  if (hasBlanks) {
    if (
      !Array.isArray(record.blanks) ||
      record.blanks.length < 1 ||
      record.blanks.length > MAX_BLANKS
    ) {
      return undefined;
    }
    const blanks: Array<{ answers: string[] }> = [];
    for (const entry of record.blanks) {
      const answers =
        typeof entry === "object" && entry !== null
          ? (entry as Record<string, unknown>).answers
          : undefined;
      if (!Array.isArray(answers) || answers.length < 1 || answers.length > MAX_BLANK_ANSWERS) {
        return undefined;
      }
      const parsed = answers.map((answer) => boundedString(answer, MAX_BLANK_ANSWER));
      if (!parsed.every((answer) => answer !== undefined)) return undefined;
      blanks.push({ answers: parsed });
    }
    if ((question.match(/_{3,}/g) ?? []).length !== blanks.length) return undefined;
    const card = {
      ...reply,
      question: question.replace(/(?<!\\)\$([^$]+)\$/gu, (span, tex: string) =>
        /[\\^_{=]/u.test(tex) && !/_{3,}/u.test(tex) ? `$${tex.trim()}$` : span,
      ),
      blanks,
      ...explained,
      ...(keyPoints === undefined ? {} : { keyPoints }),
      ...(record.picturesChecked === true ? { picturesChecked: true as const } : {}),
    };
    return fitsCardBytes(card) ? card : undefined;
  }
  if (hasNumber) {
    if (typeof record.number !== "object" || record.number === null) return undefined;
    const number = record.number as Record<string, unknown>;
    if (
      typeof number.answer !== "number" ||
      !Number.isFinite(number.answer) ||
      typeof number.tolerance !== "number" ||
      !Number.isFinite(number.tolerance) ||
      number.tolerance < 0
    ) {
      return undefined;
    }
    // Models often send "" for a unitless number.
    const unit = typeof number.unit === "string" ? number.unit.trim() : undefined;
    if (
      (number.unit !== undefined && unit === undefined) ||
      (unit?.length ?? 0) > MAX_NUMBER_UNIT
    ) {
      return undefined;
    }
    const card = {
      ...reply,
      question,
      ...explained,
      number: { answer: number.answer, tolerance: number.tolerance, ...(unit ? { unit } : {}) },
      ...(keyPoints === undefined ? {} : { keyPoints }),
      ...(record.picturesChecked === true ? { picturesChecked: true as const } : {}),
    };
    return fitsCardBytes(card) ? card : undefined;
  }
  const card = {
    ...reply,
    question,
    ...explained,
    ...(keyPoints === undefined ? {} : { keyPoints }),
    ...(record.picturesChecked === true ? { picturesChecked: true as const } : {}),
  };
  return fitsCardBytes(card) ? card : undefined;
}

const normalizedAnswer = (value: string) => value.trim().replace(/\s+/g, " ");

const blankAnswerKey = (value: string) =>
  value
    .replace(/[\s$]/gu, "")
    .replace(/[−–]/gu, "-")
    .replace(
      /[⁰¹²³⁴⁵⁶⁷⁸⁹]+/gu,
      (digits) => `^${[...digits].map((digit) => "⁰¹²³⁴⁵⁶⁷⁸⁹".indexOf(digit)).join("")}`,
    )
    .replace(/\*\*/gu, "^")
    // Only a number leaves its braces: e^{2t} is not e^2 t, and 2*3 is not 23.
    .replace(/\^\{(-?\d+)\}/gu, "^$1")
    .replace(/(?<!\d)[*×·⋅]|[*×·⋅](?!\d)/gu, "");

// Symbols and units (m vs M, Co vs CO, mPa vs MPa) keep their case: short or mixed-case answers.
export function blankAnswerRight(
  blank: { readonly answers: ReadonlyArray<string> },
  input: string,
) {
  const answer = normalizedAnswer(input);
  return blank.answers.some((accepted) => {
    const expected = normalizedAnswer(accepted);
    const expectedKey = blankAnswerKey(expected);
    const answerKey = blankAnswerKey(answer);
    return expectedKey.length <= 2 || /.\p{Lu}/u.test(expectedKey)
      ? expectedKey === answerKey
      : expectedKey.toLocaleLowerCase() === answerKey.toLocaleLowerCase();
  });
}

export function parseNumberAnswer(input: string): number | undefined {
  const trimmed = input.trim().replace(/\u2212/g, "-");
  if (trimmed.length === 0) return undefined;
  let parsed = Number(trimmed);
  if (Number.isNaN(parsed) && /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(trimmed)) {
    parsed = Number(trimmed.replace(/,/g, ""));
  } else if (Number.isNaN(parsed) && /^-?\d*,\d+$/.test(trimmed)) {
    parsed = Number(trimmed.replace(",", "."));
  }
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function numberAnswerRight(number: NonNullable<QuestionCard["number"]>, input: string) {
  const parsed = parseNumberAnswer(input);
  // Relative slack only absorbs float error such as 0.1 + 0.2.
  return (
    parsed !== undefined &&
    Math.abs(parsed - number.answer) <= number.tolerance + 1e-9 * Math.abs(number.answer)
  );
}

export function numberAnswerExpected(number: NonNullable<QuestionCard["number"]>) {
  const tolerance = number.tolerance === 0 ? "" : ` (within ${number.tolerance})`;
  return `${number.answer}${number.unit ? ` ${number.unit}` : ""}${tolerance}`;
}

export function readQuizCard(value: unknown): QuizCard | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const answer = boundedString(record.answer, MAX_ANSWER);
  const explanation = boundedString(record.explanation, MAX_EXPLANATION);
  const question = boundedString(record.question, MAX_QUESTION);
  const reply = readReply(record);
  const level = record.level;
  const wrongOptions = record.wrongOptions;
  if (
    answer === undefined ||
    reply === undefined ||
    explanation === undefined ||
    question === undefined ||
    typeof level !== "string" ||
    !LEVELS.has(level as QuizLevel) ||
    !Array.isArray(wrongOptions) ||
    wrongOptions.length < MIN_WRONG_OPTIONS ||
    wrongOptions.length > MAX_WRONG_OPTIONS
  ) {
    return undefined;
  }
  const parsed = wrongOptions.map((entry) => {
    if (typeof entry !== "object" || entry === null) return undefined;
    const item = entry as Record<string, unknown>;
    const option = boundedString(item.option, MAX_OPTION);
    const wrongIdea = boundedString(item.wrongIdea, MAX_WRONG_IDEA);
    return option === undefined || wrongIdea === undefined ? undefined : { option, wrongIdea };
  });
  if (parsed.some((entry) => entry === undefined)) return undefined;
  return {
    ...reply,
    answer,
    explanation,
    level: level as QuizLevel,
    question,
    wrongOptions: parsed as QuizCard["wrongOptions"],
    ...(record.picturesChecked === true ? { picturesChecked: true as const } : {}),
  };
}

export function quizCardProblem(card: QuizCard): string | undefined {
  const options = [card.answer, ...card.wrongOptions.map((entry) => entry.option)];
  if (
    options.some((option) => /all of the above|none of the above|\(recommended\)/i.test(option))
  ) {
    return 'Options must not contain "all of the above", "none of the above", or "(Recommended)".';
  }
  const seen = new Set<string>();
  for (const option of options) {
    const key = option.trim().toLocaleLowerCase();
    if (seen.has(key)) return "Options must be unique (ignoring case and surrounding whitespace).";
    seen.add(key);
  }
  if (!fitsCardBytes(card)) {
    return "The card is too long: shorten the reply, question, explanation or wrong ideas.";
  }
  return undefined;
}

function hashSeed(seed: string) {
  let hash = 2166136261;
  for (const char of seed) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return () => {
    hash += hash << 13;
    hash ^= hash >>> 7;
    hash += hash << 3;
    hash ^= hash >>> 17;
    hash += hash << 5;
    return (hash >>> 0) / 4294967296;
  };
}

export function shuffledQuizOptions(card: QuizCard, seed: string) {
  const random = hashSeed(seed);
  const options = [
    { option: card.answer, correct: true },
    ...card.wrongOptions.map((entry) => ({ ...entry, correct: false })),
  ];
  for (let index = options.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [options[index], options[other]] = [options[other]!, options[index]!];
  }
  return options;
}

export function quizRevealWrongIdeas(
  options: ReturnType<typeof shuffledQuizOptions>,
  pickedOption?: string,
) {
  return options.flatMap((option) => {
    if (!("wrongIdea" in option) || option.option !== pickedOption) return [];
    return [
      {
        option: option.option,
        label: `Wrong idea behind ${option.option}:`,
        wrongIdea: option.wrongIdea,
      },
    ];
  });
}

export function quizAnswerMessage(input: {
  readonly answer: string | null;
  readonly correct: boolean;
  readonly confidence?: number;
  readonly shownOptions: ReadonlyArray<string>;
  readonly thinking?: string;
}) {
  const thinking = input.thinking?.trim();
  const options = ` Options as shown: ${input.shownOptions.map((option, index) => `${index + 1}. "${option}"`).join("; ")}.`;
  if (input.answer === null) {
    return `Quiz answer: I don't know.${options}${thinking ? ` My thinking: ${thinking}` : ""}`;
  }
  const result = `Quiz answer: "${input.answer}", ${input.correct ? "right" : "wrong"}.`;
  const confidence = input.confidence === undefined ? "" : ` Confidence: ${input.confidence}%.`;
  return `${result}${confidence}${options}${thinking ? ` My thinking: ${thinking}` : ""}`;
}

export function blanksAnswerMessage(input: {
  readonly answers: ReadonlyArray<string>;
  readonly card: QuestionCard;
  readonly thinking?: string;
}) {
  const thinking = input.thinking?.trim();
  const results = input.answers.map((answer, index) => {
    const blank = input.card.blanks?.[index];
    return `${index + 1}. "${normalizedAnswer(answer)}", ${blank && blankAnswerRight(blank, answer) ? "right" : "wrong"}`;
  });
  return `Blanks answer: ${results.join("; ")}.${thinking ? ` My thinking: ${thinking}` : ""}`;
}

export function numberAnswerMessage(input: {
  readonly answer: string;
  readonly card: QuestionCard;
  readonly thinking?: string;
}) {
  const thinking = input.thinking?.trim();
  const number = input.card.number;
  const suffix = number?.unit ? ` ${number.unit}` : "";
  const result = `Number answer: "${input.answer}${suffix}", ${number && numberAnswerRight(number, input.answer) ? "right" : "wrong"}.`;
  return `${result}${thinking ? ` My thinking: ${thinking}` : ""}`;
}

export function questionCardUnknownMessage(card: QuestionCard) {
  return card.number !== undefined && card.explanation !== undefined
    ? "Number answer: I don't know."
    : card.blanks !== undefined && card.explanation !== undefined
      ? "Blanks answer: I don't know."
      : "I don't know.";
}

/** The grade in a `quizAnswerMessage`, so analytics can count answers without their text. */
export function quizAnswerGrade(text: string): "right" | "wrong" | "unknown" | undefined {
  if (text.startsWith("Quiz answer: I don't know.")) return "unknown";
  // shortcut: an option whose own text holds `", right.` misgrades; quote answers if counts drift.
  const graded = /^Quiz answer: ".*?", (right|wrong)\./s.exec(text)?.[1];
  return graded === "right" || graded === "wrong" ? graded : undefined;
}

export type ParsedCardAnswer =
  | {
      readonly kind: "skipped";
      readonly label: string;
      readonly explained?: true;
      readonly withdrawn?: true;
    }
  | {
      readonly kind: "quiz";
      readonly answer: string | null;
      readonly grade: "right" | "wrong" | "unknown";
    }
  | {
      readonly kind: "blanks";
      readonly answers: ReadonlyArray<{
        readonly answer: string;
        readonly grade: "right" | "wrong";
      }>;
    }
  | {
      readonly kind: "number";
      readonly answer: string;
      readonly grade: "right" | "wrong";
    };

export function parseCardAnswer(text: string): ParsedCardAnswer | undefined {
  if (text.trim() === WITHDRAWN_CARD_LABEL)
    return { kind: "skipped", label: WITHDRAWN_CARD_LABEL, withdrawn: true };
  if (/^(?:Number|Blanks) answer: I don't know\./u.test(text))
    return { kind: "skipped", label: "I don't know.", explained: true };
  if (text.trim() === "I don't know." || text === CARD_SKIPPED || text === CARD_REPLIED)
    return { kind: "skipped", label: text.trim() };
  if (text.startsWith("Quiz answer: I don't know.")) {
    return { kind: "quiz", answer: null, grade: "unknown" };
  }
  const quiz = /^Quiz answer: "(.*?)", (right|wrong)\./s.exec(text);
  if (quiz) return { kind: "quiz", answer: quiz[1]!, grade: quiz[2] as "right" | "wrong" };

  const number = /^Number answer: "(.*?)", (right|wrong)\./s.exec(text);
  if (number) return { kind: "number", answer: number[1]!, grade: number[2] as "right" | "wrong" };

  const blanks = text.startsWith("Blanks answer: ")
    ? text.slice("Blanks answer: ".length)
    : undefined;
  if (!blanks) return undefined;
  const answers = [...blanks.matchAll(/\d+\. "(.*?)", (right|wrong)(?=; \d+\. "|\.)/g)].map(
    (match) => ({
      answer: match[1]!,
      grade: match[2] as "right" | "wrong",
    }),
  );
  return answers.length > 0 ? { kind: "blanks", answers } : undefined;
}

export function cardAnswerVerdictLength(text: string) {
  const trimmed = text.trimStart();
  const paragraphEnd = trimmed.indexOf("\n\n");
  return paragraphEnd === -1 ? text.length : text.length - trimmed.length + paragraphEnd;
}

// The card's item id rides in the answer text so every client, after reloads, knows which card it answered.
const CARD_ANSWER_TAG = /\n\n\(card (\S+)\)$/;

export function cardAnswerId(text: string): string | undefined {
  return CARD_ANSWER_TAG.exec(text)?.[1];
}

/** A lesson run started by a card answer, and whether the learner sees a why for it yet. */
export type LessonAnswerRun = "why-pending" | "why-shown";

/** A quiz card shows its own explanation; other answers wait for the tutor's first words. */
export function lessonAnswerRun(answerText: string, tutorWordsInRun: boolean): LessonAnswerRun {
  const answer = parseCardAnswer(withoutCardAnswerTag(answerText));
  return tutorWordsInRun ||
    answer?.kind === "quiz" ||
    answer?.kind === "number" ||
    answer?.kind === "blanks" ||
    answer?.explained === true
    ? "why-shown"
    : "why-pending";
}

/** The lesson progress label after a card answer: checking until a why is out, writing from 10 s. */
export function lessonAnswerProgressStage(
  elapsedSeconds: number,
  run: LessonAnswerRun,
): "checking" | "writing" {
  return run === "why-shown" && elapsedSeconds >= 10 ? "writing" : "checking";
}

export function cardAnswerMessage(text: string, cardId: string) {
  return `${text}\n\n(card ${cardId})`;
}

// The shown order is for the tutor; the learner's own message hides it.
const SHOWN_OPTIONS = / Options as shown: \d+\. ".*?"(?:; \d+\. ".*?")*\./su;

function withoutShownOptions(text: string) {
  return text.replace(SHOWN_OPTIONS, "");
}

export function cardAnswerDisplayText(text: string) {
  const shown = withoutShownOptions(withoutCardAnswerTag(text));
  // Only a card's own answer carries its tag; a typed look-alike keeps its words.
  if (shown === withoutShownOptions(text)) return shown;
  if (shown.startsWith("Blanks answer: ")) {
    const thinkingAt = shown.indexOf(" My thinking:");
    const answer = thinkingAt === -1 ? shown : shown.slice(0, thinkingAt);
    const thinking = thinkingAt === -1 ? "" : shown.slice(thinkingAt);
    return answer.replace(/(\d+\. ".*?"), (right|wrong)(?=; \d+\. "|\.)/g, "$1") + thinking;
  }
  return shown.replace(/^((?:Quiz|Number) answer: ".*?"), (right|wrong)\./s, "$1.");
}

// The card shows its own grade, so the tutor's reply gives only the why (APP-173).
// One lazy scan, no repeated group: a typed "Blanks answer: …" must not backtrack.
const CARD_GRADE =
  /^(?:(?:Quiz|Number) answer: ".*?", (?:right|wrong)\.|Blanks answer: \d+\. [^\n]*?, (?:right|wrong)\.)/su;

/** The card itself shows this answer's grade: a quiz pick, number or blanks, not "I don't know" or a skip. */
export function cardAnswerGraded(text: string) {
  const answer = parseCardAnswer(text);
  return (
    answer?.kind === "blanks" ||
    (answer !== undefined && "grade" in answer && answer.grade !== "unknown")
  );
}

// Opus at Extra High plans the whole next step before its first word when the note also says how to
// teach it: walk r20 waited 21-110 s for the why, learn.4's shorter note 2-5 s (r19b). So the rest
// of the step comes in send_to_user's result (AFTER_WHY_SENT), once the why is out.
const sendFirst = (what: string) =>
  `before any other tool call, send ${what} with send_to_user. Until it is sent, think only about those lines, not about earlier turns, a picture, a card or the next step; plan those after it is sent.`;
const WHY_FIRST = sendFirst("just that in a line or two");
// At High, Opus kept the teaching it planned after the why in thinking and picture labels (APP-190).
// At Extra High it worked out the picture's layout and the next card before any teaching word,
// up to 4 minutes (walk r21, APP-200). The note ties teaching to posting a card: a bare "teach"
// made the tutor teach while another of its cards was open (learn-several-cards-no-early-reveal).
const WORDS_FIRST =
  "Until those words are sent, think only about them, not about a picture's layout or the card; plan those after. Your thinking never reaches the learner, and a picture's labels don't teach on their own.";
const TEACH_IN_WORDS = `When you post the next card, first teach its step in words the learner sees, sent with send_to_user before any picture or the card. ${WORDS_FIRST}`;

// send_to_user's result for the first message after a card answer. Walk r20 said a wrong answer's
// reason again in the next lead and a picture caption.
export const AFTER_WHY_SENT = `Shown to the learner. Don't say it again, now or later (in a lead, reply or picture). Unless it already taught the next step, teach that next, in words, before any picture or card: send that teaching with send_to_user. ${WORDS_FIRST}`;

function cardAnswerNote(parsed: ParsedCardAnswer | undefined) {
  // Free text (opening checks too): a quick verdict once used terms before teaching defined them (APP-185).
  if (parsed === undefined)
    return `The card is now closed for the learner. If this message asks for help instead of answering, give the help, then ask the card again as a new card; never send them back to the closed card. Otherwise give your verdict (what holds and what is missing or wrong, judged against the answer you wrote before asking) in plain words, using no term you haven't taught: ${WHY_FIRST}`;
  if (parsed.kind === "skipped" && parsed.explained !== true)
    return `The card shows them nothing more. Work its answer out first: ${sendFirst("that working in a few short plain steps")}`;
  // Quiz, number and blanks cards show their explanation, so a why repeated it (APP-190, APP-196).
  const rework = "don't repeat or rework them or reuse its numbers (teach on with a new case)";
  const shown =
    parsed.kind === "quiz"
      ? parsed.grade === "unknown"
        ? `the right answer, its explanation and the wrong idea behind each option; ${rework}`
        : "this grade, its explanation and the wrong idea behind their pick; don't repeat them"
      : parsed.kind === "skipped"
        ? `the right answer and its explanation; ${rework}`
        : "this grade, the right answer and its explanation; don't repeat them";
  return `The card already shows the learner ${shown}, now or later. If their thinking holds something the card doesn't answer (a slip, a wrong claim, a question), answer just that first: ${WHY_FIRST} Otherwise send no why. ${TEACH_IN_WORDS}`;
}

export function withCardGradeNote(text: string) {
  const answer = withoutCardAnswerTag(text);
  if (answer === text) return text;
  const note = cardAnswerNote(parseCardAnswer(answer));
  return CARD_GRADE.test(answer)
    ? text.replace(CARD_GRADE, `$& ${note}`)
    : text.replace(CARD_ANSWER_TAG, `\n\n${note}$&`);
}

export function withoutCardAnswerTag(text: string) {
  return text.replace(CARD_ANSWER_TAG, "");
}

function epochMillis(value: unknown) {
  if (DateTime.isDateTime(value)) return DateTime.toEpochMillis(value);
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") return Date.parse(value) || 0;
  return 0;
}

const CARD_SKIPPED = "Skipped.";
const CARD_REPLIED = "Replied in the chat.";
export const WITHDRAWN_CARD_LABEL =
  "Withdrawn: this card's answer key was wrong, so it isn't graded.";

export function regradedCardAnswer(answer: string, outcome: "right" | "void") {
  if (outcome === "void") return WITHDRAWN_CARD_LABEL;
  // Only the grades change: the learner's own thinking may say "wrong" too.
  if (!answer.startsWith("Blanks answer: "))
    return answer.replace(/^((?:Quiz|Number) answer: ".*?"), wrong\./su, "$1, right.");
  const end = answer.indexOf(" My thinking: ");
  const grades = end === -1 ? answer : answer.slice(0, end);
  return `${grades.replace(/", wrong(?=; \d+\. "|\.)/gu, '", right')}${answer.slice(grades.length)}`;
}

/** A tutor's card_regrade changes only a card that already has an answer. */
export function applyCardRegrade(
  answers: Map<string, string>,
  regrade: { readonly cardItemId: string; readonly outcome: "right" | "void" },
) {
  const id = [...answers.keys()].find(
    (key) => key === regrade.cardItemId || regrade.cardItemId.endsWith(`:native-item:${key}`),
  );
  const answer = id === undefined ? undefined : answers.get(id);
  if (id !== undefined && answer !== undefined)
    answers.set(id, regradedCardAnswer(answer, regrade.outcome));
}

export function answeredCardAnswers(
  messages: Iterable<{
    readonly role: string;
    readonly text: string;
    readonly id?: string;
    readonly createdAt?: unknown;
  }>,
  closedCardIds: Iterable<string> = [],
  regrades: Iterable<{ readonly cardItemId: string; readonly outcome: "right" | "void" }> = [],
): ReadonlyMap<string, string> {
  // Card replies are appended to the projection last, so restore time order.
  const chronological = [...messages]
    .map((message, index) => ({ message, index, at: epochMillis(message.createdAt) }))
    .sort((left, right) => left.at - right.at || left.index - right.index)
    .map(({ message }) => message);
  const answers = new Map<string, string>();
  const isCardReply = (message: (typeof chronological)[number]) =>
    message.role === "assistant" && message.id?.endsWith(":reply") === true;
  const isFreeMessage = (message: (typeof chronological)[number]) =>
    message.role === "user" && !CARD_ANSWER_TAG.test(message.text);
  for (const message of chronological) {
    const match = message.role === "user" ? CARD_ANSWER_TAG.exec(message.text) : null;
    if (match !== null) answers.set(match[1]!, message.text.slice(0, match.index));
  }
  // A newer card after a message that answered no card closes the cards left open before it.
  const lastCard = chronological.findLastIndex(isCardReply);
  const cutoff = chronological.slice(0, lastCard).findLastIndex(isFreeMessage);
  for (const message of chronological.slice(0, Math.max(cutoff, 0))) {
    const id = isCardReply(message) ? message.id!.slice(0, -":reply".length) : undefined;
    if (id !== undefined && !answers.has(id)) answers.set(id, CARD_REPLIED);
  }
  for (const id of closedCardIds) answers.set(id, CARD_SKIPPED);
  for (const regrade of regrades) applyCardRegrade(answers, regrade);
  return answers;
}

/** Tutors sometimes tag a picture's forCard with the card's bare native tool id. */
export function isCardAnswered(answers: ReadonlyMap<string, string>, cardId: string) {
  return (
    answers.has(cardId) || [...answers.keys()].some((id) => id.endsWith(`:native-item:${cardId}`))
  );
}

/** The item id of the newest card the learner has not answered, as the lesson shows it open. */
export function openLessonCardItemId(
  messages: ReadonlyArray<{
    readonly role: string;
    readonly text: string;
    readonly id?: string;
    readonly createdAt?: unknown;
  }>,
): string | undefined {
  const answered = answeredCardAnswers(messages);
  const newest = messages
    .filter((message) => message.role === "assistant" && message.id?.endsWith(":reply") === true)
    .reduce<(typeof messages)[number] | undefined>(
      (latest, message) =>
        latest === undefined || epochMillis(message.createdAt) >= epochMillis(latest.createdAt)
          ? message
          : latest,
      undefined,
    );
  const id = newest?.id?.slice(0, -":reply".length);
  return id === undefined || answered.has(id) ? undefined : id;
}

/** What would give a card away: a quiz's right option, a number card's number, a blank's answers. */
export function lessonCardAnswers(card: LessonCard): ReadonlyArray<string> {
  if ("answer" in card) return [card.answer];
  return [
    ...(card.number === undefined
      ? []
      : [
          String(card.number.answer),
          ...(card.number.unit ? [`${card.number.answer} ${card.number.unit}`] : []),
        ]),
    ...(card.blanks ?? []).flatMap((blank) => blank.answers),
    ...("keyPoints" in card ? (card.keyPoints ?? []) : []),
  ];
}

/** A word a card lists as new to the learner, with its meaning in plain words. */
export interface CardTerm {
  readonly term: string;
  readonly meaning: string;
}

const MARKS = '[*_`$"\u201c\u201d]*';
const wordLike = (term: string) =>
  /^[\p{Script=Latin}\p{N}]/u.test(term) && /[\p{Script=Latin}\p{N}]$/u.test(term);
// Bare exp is maths only in lower case: not "the EXP column" or "Exp 3".
const caseless = (term: string) => wordLike(term) && term !== "exp";
// Plurals share a stem (logits, logit). Symbols match after kΩ's k or 10's 0, never inside μF.
const termAt = (term: string) => {
  if (term === "<" || term === ">")
    return `(?<=[\\p{L}\\p{N}_)}][ \\t]+)${term}(?=[ \\t]+[-+−]?[\\p{L}\\p{N}_(])`;
  if (term === "°") return "°(?![CFK])";
  if (term === "exp")
    return "(?<![\\p{L}\\p{N}_./\\\\-])exp(?:(?=\\s*(?:\\\\left\\s*)?[({])|(?![\\p{L}\\p{N}_/-])(?!\\.\\s*\\d))";
  const stem = term.replace(/(?<=\p{L}{3})(?<![siu])s$/u, "");
  const escaped = stem.replace(/[\\^$.*+?()[\]{}|/]/gu, "\\$&");
  return wordLike(stem)
    ? `(?<![\\p{L}\\p{N}_./\\\\-])${escaped}(?:e?s)?(?![\\p{L}\\p{N}_/-])`
    : `${escaped}${/\p{L}$/u.test(stem) ? "(?!\\p{L})" : ""}`;
};
const definedAt = (at: string, flags: string, text: string, meaning: string) => {
  if (
    new RegExp(
      `${at}(?:\\([^)\\n]{0,20}\\))?(?:\\s+\\p{L}+)?${MARKS}\\s*(?:(?:is|are)\\s+(?:an?|the|one|how|what|when|where|any|each|every)\\s|means\\s|refers?\\s+to\\s|,\\s+(?:an?|the|which|meaning|i\\.e\\.)\\s(?!(?:and|or)\\s))` +
        `|\\(\\s*(?:the|an?|its|called)?\\s*${MARKS}${at}${MARKS}\\s*\\)` +
        `|(?:called|known\\s+as|named)\\s+(?:the\\s+|an?\\s+|its\\s+)?${MARKS}${at}`,
      flags,
    ).test(text)
  )
    return true;
  const wanted = stems(meaning);
  const labels = new RegExp(
    // exp(x): … defines exp; the short argument sits between the term and its colon.
    `${at}(?:\\([^)\\n]{0,20}\\)${MARKS}(?=\\s*[:\\u2013\\u2014]))?(?:\\s+\\p{L}+)?${MARKS}\\s*(?:\\(([^)\\n]{0,200})\\)|[:\\u2013\\u2014]\\s*([^.!?\\n]{0,200}))`,
    `g${flags}`,
  );
  return [...text.matchAll(labels)].some((match) => {
    // "top-p and top-k: two sampling settings" describes the pair, not top-k alone (walk r17).
    const grouped =
      match[2] !== undefined &&
      /[\p{L}\p{N}-]+\s+(?:and|or)\s+$/u.test(
        text.slice(Math.max(0, match.index - 80), match.index),
      );
    return !grouped && [...stems(match[1] ?? match[2] ?? "")].some((stem) => wanted.has(stem));
  });
};

const TEX_CHARACTERS: Record<string, string> = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  Gamma: "Γ",
  delta: "δ",
  Delta: "Δ",
  epsilon: "ε",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  vartheta: "θ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  Lambda: "Λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  Xi: "Ξ",
  pi: "π",
  Pi: "Π",
  rho: "ρ",
  varrho: "ρ",
  sigma: "σ",
  Sigma: "Σ",
  varsigma: "σ",
  tau: "τ",
  phi: "φ",
  varphi: "φ",
  varkappa: "κ",
  varpi: "π",
  Phi: "Φ",
  omega: "ω",
  Omega: "Ω",
  chi: "χ",
  psi: "ψ",
  Psi: "Ψ",
  Upsilon: "Υ",
  upsilon: "υ",
  Theta: "Θ",
  approx: "≈",
  times: "×",
  div: "÷",
  pm: "±",
  exp: "exp",
};
// What the learner reads in rendered TeX: $V_{IH}$ as V_IH, \approx as ≈, $T<1$ as T < 1.
const asRead = (text: string) =>
  text
    .replace(MATH, (math) => math.replace(/\s*([<>])\s*/gu, " $1 "))
    .replace(/\^(?:\\circ(?![A-Za-z])|\{\\circ\})/gu, "°")
    .replace(
      /\\([A-Za-z]+)(?![A-Za-z])/gu,
      (command, name: string) => TEX_CHARACTERS[name] ?? command,
    )
    .replace(/_\{([^{}]*)\}/gu, "_$1");
const MATH = /\$\$[^]*?\$\$|\\\[[^]*?\\\]|\\\([^]*?\\\)|\$[^$\n]+?\$/gu;

// Symbols an empty map leaves unexplained (walk r15), glossed once per lesson.
const SYMBOL_TERMS: ReadonlyArray<CardTerm & { readonly when?: RegExp }> = [
  { term: "≈", meaning: "about equal to" },
  { term: "±", meaning: "plus or minus" },
  { term: "Ω", meaning: "ohms, the unit of electrical resistance; kΩ is a thousand ohms" },
  { term: "<", meaning: "less than" },
  { term: ">", meaning: "greater than" },
  { term: "°", meaning: "degrees, the unit for angles; a full turn is 360°" },
  {
    term: "logarithm",
    meaning: "the power you raise a base to, to get a number: log₁₀ 1000 = 3 because 10³ = 1000",
  },
  {
    term: "right angle",
    meaning: "a square corner, exactly 90°",
    when: /90|°|degree|triangle|perpendicular|corner|\b(?:surfaces?|lines?|sides?|forces?|ramps?)\b/iu,
  },
  {
    term: "parallel",
    meaning: "running side by side in the same direction, never meeting, like train rails",
    // Not lines, sides or rails: circuits run "in parallel" between supply rails.
    when: /geometr|\bparallel lines\b|\b(?:ramps?|slopes?|inclines?|surfaces?|axis|axes|planes?)\b/iu,
  },
  { term: "÷", meaning: "divided by" },
  { term: "×", meaning: "multiplied by" },
  { term: "→", meaning: "leads to, or turns into" },
  {
    term: "exp",
    meaning:
      "a calculator button: e (about 2.718) raised to the power of the number in brackets; each +1 in that number multiplies the result by about 2.72",
  },
  {
    term: "distribution",
    meaning: "the full list of chances, one for each possible outcome, adding up to 1",
    when: /probabilit|chance|likel|softmax|token/iu,
  },
  {
    term: "the update",
    meaning: "the training step that adjusts the model's internal numbers (its weights)",
    when: /train|rollout|reward|gradient|weight|policy/iu,
  },
];

const SENTENCE_END = /[.;!?\n](?!\d)/gu;
// The use's sentence and the one before it ("…as probabilities. That makes this distribution…").
const sentenceAt = (text: string, index: number) => {
  const ends = [...text.matchAll(SENTENCE_END)].map((end) => end.index);
  const before = ends.filter((end) => end < index);
  return text.slice((before.at(-2) ?? -1) + 1, ends.find((end) => end >= index) ?? text.length);
};

const withoutCodeOrTags = (text: string) =>
  text.replace(
    /(`+)[^]*?\1|(~{3,})[^]*?\2|<(?:pre|code)\b[^>]*>[^]*?<\/(?:pre|code)>|<!--[\s\S]*?-->|<\/?[A-Za-z][\w:-]*(?:\s[^<>]*)?>/gu,
    (span) => span.replace(/[^\n]/g, " "),
  );

/** Wraps short bare symbols in math so card text renders their subscripts. */
export function withBareMathSymbols(text: string) {
  const protectedSpans: string[] = [];
  const masked = text.replace(
    /(`+)[\s\S]*?\1|(~{3,})[\s\S]*?\2|\$\$[^]*?\$\$|\\\[[^]*?\\\]|\\\([^]*?\\\)|\$[^$\n]+?\$|https?:\/\/[^\s)]+|(?<![\p{L}\p{N}_}\])])(?:[A-Za-z]:[\\/]|\/(?!\/)|\.\.?\/)[^\s)]+/gu,
    (span) => {
      const index = protectedSpans.push(span) - 1;
      return `\u0000${index}\u0000`;
    },
  );
  const wrapped = masked.replace(
    /(?<![\p{L}\p{N}_.])([A-Zα-ωΑ-Ω]|[a-z](?=_(?:\{|[0-9]|[A-Za-z](?![\p{L}\p{N}_]))))_(\{[^{}\n]{1,20}\}|[A-Za-z0-9]+)(?![\p{L}\p{N}_]|\.\w)/gu,
    // TeX subscripts one character unless braced: F_N, but T_{max}.
    (_, symbol: string, subscript: string) =>
      `$${symbol}_${subscript.length > 1 && !subscript.startsWith("{") ? `{${subscript}}` : subscript}$`,
  );
  const equations = wrapped.replace(
    // Spaces and tabs only (inline maths can't cross a line break), and a dot only inside a number
    // (a list's "1." stays outside).
    /(?<![\p{L}\p{N}_.])[[(]?[-−–]?\d(?:[\d, \t()[\]+\-−–×÷*/=≈]|\.(?=\d))*\d[\])]?(?![\p{L}\p{N}_])/gu,
    (span) =>
      !/[=≈]/u.test(span) ||
      !/[+\-−–×÷*/]/u.test(span.replace(/^[[(]?[-−–]/u, "")) ||
      (span.match(/[([]/gu)?.length ?? 0) !== (span.match(/[)\]]/gu)?.length ?? 0)
        ? span
        : `$${span
            .replace(/\s*×\s*/gu, " \\times ")
            .replace(/\s*÷\s*/gu, " \\div ")
            .replace(/\s*≈\s*/gu, " \\approx ")
            .replace(/[−–]/gu, "-")}$`,
  );
  return equations.replace(
    /\u0000(\d+)\u0000/gu,
    (_, index: string) => protectedSpans[Number(index)]!,
  );
}

/**
 * Adds a listed term's meaning after its first undefined use in the reply, or on a line below it when
 * that use is in TeX or code or the term isn't in the reply. `around` is the text with the card;
 * `earlier` is the lesson before the learner's last message. Text above can land after the card.
 */
export function withTermMeanings(input: {
  readonly reply: string;
  readonly terms: ReadonlyArray<CardTerm>;
  readonly around: string;
  readonly answers: ReadonlyArray<string>;
  readonly earlier?: string;
}): string {
  const lower = (value: string) => value.trim().toLocaleLowerCase();
  const answers = input.answers.map(lower).filter((answer) => answer.length >= 3);
  const shown = asRead(withoutCodeOrTags(`${input.around}\n${input.reply}`));
  const symbols = SYMBOL_TERMS.filter(
    (symbol) =>
      // A sense word counts only with its sense's words nearby ("power distribution" is not a probability one).
      [
        ...shown.matchAll(new RegExp(termAt(symbol.term), caseless(symbol.term) ? "giu" : "gu")),
      ].some(
        ({ index }) => symbol.when === undefined || symbol.when.test(sentenceAt(shown, index)),
      ) && !input.terms.some((listed) => lower(listed.term) === lower(symbol.term)),
  );
  const above = asRead(`${input.earlier ?? ""}\n${input.around}`);
  const replyProse = withoutCodeOrTags(input.reply);
  const original = `${above}\n${asRead(input.reply)}`;
  const originalProse = withoutCodeOrTags(original);
  let reply = input.reply;
  const insertions: Array<{ at: number; text: string }> = [];
  const lines: Array<{ readonly text: string; readonly paragraph?: number }> = [];
  for (const { term, meaning } of [...input.terms, ...symbols]) {
    const name = term.trim();
    const plain = meaning.trim().replace(/[.\s]+$/u, "");
    if (name === "" || plain === "") continue;
    const meaningTokens = new Set(coverageTokens(plain));
    const leaks = (answer: string) => {
      const tokens = coverageTokens(answer);
      const shared = tokens.filter((token) => meaningTokens.has(token)).length;
      return lower(plain).includes(answer) || (shared >= 2 && shared / tokens.length >= 0.5);
    };
    if (answers.some((answer) => lower(name).includes(answer) || leaks(answer))) continue;
    // "Theta (θ)" is also written theta or θ.
    const named = /^(.+?)\s*\((.+)\)$/u.exec(name);
    const names = [name, ...(named === null ? [] : [named[1]!, named[2]!])];
    const at = `(?:${names.map(termAt).join("|")})`;
    // Greek and symbol names keep their case: Ω is not ω, μ is not the micro sign µ.
    const flags = names.some(caseless) ? "iu" : "u";
    const builtIn = symbols.some((symbol) => symbol.term === term);
    const text = builtIn ? originalProse : original;
    if (!builtIn && !new RegExp(at, flags).test(asRead(`${input.around}\n${input.reply}`)))
      continue;
    // Most of the meaning's words right by any use: the lesson may define it after an earlier use.
    const meaningCoveredNearUse = () =>
      [...text.matchAll(new RegExp(at, `g${flags}`))].some((match) => {
        const nearby = text.slice(
          Math.max(0, match.index - 100),
          match.index + match[0].length + 150,
        );
        return replyCoverage(plain, nearby.replace(new RegExp(at, `g${flags}`), " ")) >= 0.5;
      });
    const glossName = /^[>#*_+-]/u.test(name) ? `\\${name}` : name;
    if (
      definedAt(at, flags, text, plain) ||
      (builtIn &&
        // An escaped gloss line ("\\>: …") still contains the bare one.
        (text.includes(`${name}: ${plain}.`) || text.includes(`${name} (${plain})`))) ||
      new RegExp(`\\*{1,2}${at}\\*{1,2}`, flags).test(above) ||
      (!builtIn && meaningCoveredNearUse())
    )
      continue;
    const first = new RegExp(`${at}${MARKS}`, flags).exec(builtIn ? replyProse : input.reply);
    const before = first === null ? "" : reply.slice(0, first.index);
    const end = first === null ? 0 : first.index + first[0].length;
    const inCode = before.split("`").length % 2 === 0;
    const inMath = [...reply.matchAll(MATH)].some(
      (math) => end > math.index && end < math.index + math[0].length,
    );
    if (
      first === null ||
      inCode ||
      inMath ||
      // A use inside **bold** would carry the gloss into the bold run (walk r21 math).
      (reply
        .slice(0, end)
        .replace(MATH, "")
        .replace(/`[^`]*`/gu, "")
        .match(/\*\*/gu)?.length ?? 0) %
        2 !==
        0 ||
      before.split("(").length > before.split(")").length ||
      plain.includes("(") ||
      /^\s*\(/u.test(input.reply.slice(end)) ||
      /^['’]s?(?!\p{L})/u.test(input.reply.slice(end)) ||
      term === "→"
    ) {
      // Not inside a $$ block or code fence that spans a blank line.
      let fences = 0;
      const paragraph = input.reply.split(/\n{2,}/u).findIndex((part) => {
        fences += part.match(/\$\$|```/gu)?.length ?? 0;
        return fences % 2 === 0 && new RegExp(at, flags).test(asRead(withoutCodeOrTags(part)));
      });
      lines.push({
        text: `${glossName}: ${plain}.`,
        ...(paragraph < 0 ? {} : { paragraph }),
      });
      continue;
    }
    if (insertions.some((insertion) => insertion.at === end)) continue;
    insertions.push({
      at: end,
      text: ` (${plain})${/^[\p{L}\p{N}]/u.test(input.reply.slice(end)) ? " " : ""}`,
    });
  }
  for (const insertion of insertions.sort((left, right) => right.at - left.at)) {
    reply = `${reply.slice(0, insertion.at)}${insertion.text}${reply.slice(insertion.at)}`;
  }
  if (lines.length === 0) return reply;
  const paragraphs = reply.split(/\n{2,}/u);
  const end = lines.filter((line) => line.paragraph === undefined).map((line) => line.text);
  for (let index = paragraphs.length - 1; index >= 0; index -= 1) {
    const after = lines.filter((line) => line.paragraph === index).map((line) => line.text);
    if (after.length > 0) paragraphs.splice(index + 1, 0, after.join("\n\n"));
  }
  return [...paragraphs, ...(end.length === 0 ? [] : [end.join("\n\n")])].join("\n\n");
}
