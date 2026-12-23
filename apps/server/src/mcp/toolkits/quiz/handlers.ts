import {
  OrchestratorMcpFailure,
  type OrchestrationV2ThreadShell,
  type RunId,
  TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  cardAnswerGraded,
  type CardPurpose,
  cardAnswerVerdictLength,
  cardAnswerId,
  cardReplyProblem,
  foldCardReply,
  type CardTerm,
  keyPointFormula,
  parseCardAnswer,
  quizCardProblem,
  readQuestionCard,
  readQuizCard,
  withoutCardAnswerTag,
  withoutShownParagraphs,
  openLessonCardItemId,
  lessonCardAnswers,
  type LessonCard,
  MAX_REPLY,
  answerIsRestated,
  statesAnswer,
  stripHtmlText,
  withTermMeanings,
  withBareMathSymbols,
  stripLeadingCardGrade,
  withoutShownVerdictSentences,
  regradedCardAnswer,
  claimCitedPaths,
  commandReads,
  partialSourceClaimProblem,
  unpairedDollarProblem,
} from "@t3tools/shared/quizCard";
import {
  compactDynamicToolOutput,
  htmlRenderFromToolItem,
  cardRegradeFromToolItem,
  lessonCardFromToolItem,
  sentMessageFromToolItem,
} from "@t3tools/shared/toolOutput";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";

import * as CourseService from "../../../course/CourseService.ts";
import * as HtmlRender from "../../../htmlRender/HtmlRender.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller, readThread } from "../../threadAccess.ts";
import { QuizToolkit } from "./tools.ts";

const QUIZ_CARD_SHOWN = `Shown to the learner as a card. Don't repeat the question or options. Draw nothing now. When they answer, the card shows right or wrong, its explanation and the wrong idea behind their pick, so don't restate any of them; answer only what their thinking adds (a slip, a wrong claim, a question). If this turn's teaching owes a picture the explanation doesn't give, draw it then as that turn's one picture (tag it with that answered card's id using forCard) after that turn's words; then end your turn. Their pick, confidence and thinking arrive as their next message. Then:
- Read confidence with the verdict. Right and sure: step up a level. Right but unsure: one more item at this level. Wrong and sure: a real misconception; re-teach it, then retest the same wrong idea in a new setting. Wrong and unsure, or "don't know": a gap; a short fix is enough.
- Two right in a row with high confidence means the items are too easy: go up.`;

const QUESTION_CARD_SHOWN =
  "Shown to the learner as a card. Don't repeat the question. Draw nothing now. Before asking, write the full answer privately; for a free-text card, its hidden keyPoints are the points that answer must make and are never shown to the learner. Graded number or blanks cards show right or wrong, the right answer and their explanation, so start with what their thinking adds and don't restate them; a picture is owed only if the explanation doesn't give it. For free-text cards, give the verdict (right or wrong, and why) first, as text or in the next card's `verdict`. If this turn's teaching owes a picture, give the verdict as text, then the teaching in words, then draw it (tag it with that answered card's id using forCard) as that turn's only picture; then end your turn. Their answer arrives as their next message. Grade open text strictly against the answer you wrote before asking: say plainly what holds and what is missing or wrong, never soften a wrong idea.";

const cardRegradedMessage = (outcome: "right" | "void") =>
  `The card now shows ${outcome === "right" ? "Right." : "Withdrawn."} Say in one plain line what was wrong, don't restate the card, and use the corrected fact from now on, summaries included.`;

// "Checking one thing in the code: …" says what the tutor is doing, not what the learner got right (APP-130).
const STATUS_LINE =
  /^(?:checking|reading|looking (?:at|into|up)|searching|opening|loading|fetching|running|let me (?:check|look|read|see))\b(?:(?!\b(?:right|wrong|correct|incorrect|yes|no)\b)[^\n])*$/iu;

// Card replies are appended after other messages and queued sends sit in delivery order, so sort by time.
export const shownTutorText = (
  messages: ReadonlyArray<{
    readonly id: string;
    readonly role: string;
    readonly text: string;
    readonly createdAt: DateTime.Utc;
    readonly creationSource?: string;
    readonly runId?: RunId | null;
  }>,
  activeRunId?: RunId | null,
) => {
  const ordered = messages.toSorted(
    (a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt),
  );
  const isLearner = (message: (typeof ordered)[number]) =>
    message.role === "user" && message.creationSource !== "server";
  const activeRunStart =
    activeRunId === undefined || activeRunId === null
      ? -1
      : ordered.findIndex((message) => message.runId === activeRunId);
  // A steered answer joins the active run; a message queued mid-turn waits for its own (APP-190).
  const steered =
    activeRunStart === -1
      ? -1
      : ordered.findLastIndex((message) => isLearner(message) && message.runId === activeRunId);
  const lastUser =
    steered !== -1
      ? steered
      : (activeRunStart === -1 ? ordered : ordered.slice(0, activeRunStart + 1)).findLastIndex(
          isLearner,
        );
  const texts: string[] = [];
  let verdictPending =
    lastUser !== -1 && withoutCardAnswerTag(ordered[lastUser]!.text) !== ordered[lastUser]!.text;
  const answeredCard = verdictPending;
  const answeredCardId = lastUser === -1 ? undefined : cardAnswerId(ordered[lastUser]!.text);
  const answeredCardText =
    lastUser === -1 ? undefined : withoutCardAnswerTag(ordered[lastUser]!.text);
  const isShown = (message: (typeof ordered)[number]) =>
    message.role === "assistant" &&
    !/(?::|%3A)thinking(?::|%3A)/iu.test(message.id) &&
    !message.id.endsWith(":outline");
  const previousText = ordered.slice(0, Math.max(lastUser, 0)).findLast(isShown)?.text;
  const recentText = ordered
    .slice(0, Math.max(lastUser, 0))
    .filter(isShown)
    .slice(-3)
    .map((message) => message.text)
    .join("\n");
  let visibleSinceAnswer = false;
  let visibleSinceLastUser = false;
  let count = 0;
  for (const message of ordered.slice(lastUser + 1)) {
    if (!isShown(message)) continue;
    if (
      !/:reply$/u.test(message.id) &&
      message.text.trim() !== "" &&
      !STATUS_LINE.test(message.text.trim())
    ) {
      visibleSinceLastUser = true;
      if (answeredCard) visibleSinceAnswer = true;
    }
    // The verdict doesn't count as teaching, but its text is still on screen.
    let verdictLength = 0;
    if (verdictPending && !/:reply$/u.test(message.id) && !STATUS_LINE.test(message.text.trim())) {
      verdictLength = cardAnswerVerdictLength(message.text);
      verdictPending = false;
    }
    texts.push(message.text);
    count += message.text.length - verdictLength;
  }
  return {
    text: texts.join("\n"),
    earlierText: ordered
      .slice(0, Math.max(lastUser, 0))
      .filter(isShown)
      .map((message) => message.text)
      .join("\n"),
    count,
    answeredCard,
    visibleSinceAnswer,
    visibleSinceLastUser,
    answeredCardId,
    answeredCardText,
    previousText,
    recentText,
    // A server message (nudge, /compact) starts its own run after the learner's.
    runIdsSinceAnswer: [
      ...new Set([
        ...ordered
          .slice(
            Math.max(lastUser, 0),
            activeRunStart === -1 ? undefined : Math.max(activeRunStart, lastUser) + 1,
          )
          .flatMap((message) => message.runId ?? []),
        ...(activeRunStart === -1 ? [] : [activeRunId!]),
      ]),
    ],
  };
};

// Opus teaches mostly through send_to_user, which clients show as the tutor's own text (APP-176).
export const readShownTutor = Effect.gen(function* () {
  const { caller, projection } = yield* readThread(undefined, ["messages", "turnItems"], {
    turnItemTypes: ["dynamic_tool"],
    turnItemStatuses: ["completed"],
  });
  return {
    ...shownTutorText(
      [
        ...projection.messages,
        ...projection.turnItems.flatMap((item) => {
          const text = item.type === "dynamic_tool" ? sentMessageFromToolItem(item) : undefined;
          return text === undefined
            ? []
            : [
                {
                  id: item.id,
                  role: "assistant",
                  text,
                  createdAt: item.startedAt ?? item.updatedAt,
                  runId: item.runId,
                },
              ];
        }),
      ],
      caller?.activeRunId,
    ),
    // Clients close a card left open before a free message once a newer card arrives.
    skippedCardId: (() => {
      const open = openLessonCardItemId(projection.messages);
      const reply = projection.messages.find((message) => message.id === `${open}:reply`);
      const lastUser = projection.messages
        .filter((message) => message.role === "user" && message.creationSource !== "server")
        .toSorted(
          (a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt),
        )
        .at(-1);
      return reply !== undefined &&
        lastUser !== undefined &&
        cardAnswerId(lastUser.text) === undefined &&
        DateTime.toEpochMillis(reply.createdAt) < DateTime.toEpochMillis(lastUser.createdAt)
        ? open
        : undefined;
    })(),
  };
}).pipe(Effect.orElseSucceed(() => undefined));

export const partialSourceClaim = Effect.fn("quiz.partialSourceClaim")(function* (
  text: string,
  sources: ReadonlyArray<string> = [],
) {
  const paths = claimCitedPaths(text, sources);
  if (paths.length === 0) return undefined;
  const read = yield* readThread(undefined, ["turnItems"], {
    turnItemTypes: ["dynamic_tool", "command_execution"],
    turnItemStatuses: ["completed"],
  }).pipe(Effect.orElseSucceed(() => undefined));
  return partialSourceClaimProblem(
    paths,
    (read?.projection.turnItems ?? []).flatMap((item) => {
      if (item.type === "command_execution") return commandReads(item.input);
      const input =
        item.type === "dynamic_tool" && item.toolName === "Read"
          ? (item.input as { file_path?: unknown; offset?: unknown; limit?: unknown } | null)
          : null;
      return typeof input?.file_path === "string"
        ? [
            {
              text: input.file_path,
              partial: input.offset !== undefined || input.limit !== undefined,
            },
          ]
        : [];
    }),
  );
});

const REFERENCE_LOADING_MARKER = "Reference still loading";

// Walk r21 phys: a verdict said the reference hadn't loaded 5 min after it was saved. Walk r25
// phys: one graded "against my own working" with no cite line after the references were saved.
export const referenceStillLoadingProblem = Effect.fn("quiz.referenceStillLoadingProblem")(
  function* (message: string, shell?: OrchestrationV2ThreadShell) {
    const loading = message.includes(REFERENCE_LOADING_MARKER);
    const ownWorking =
      /\bmy own work(?:ing|ed)?\b/iu.test(message) &&
      !/checked against (?!my own)|no published solution/iu.test(message);
    if (!loading && !ownWorking) return undefined;
    const caller =
      shell ??
      (yield* loadCaller().pipe(Effect.orElseSucceed(() => ({ caller: undefined })))).caller;
    if (caller === undefined) return undefined;
    const courses = yield* Effect.serviceOption(CourseService.CourseService);
    if (Option.isNone(courses)) return undefined;
    const lessonThreadId = caller.sideChat?.lessonThreadId ?? caller.id;
    const course = yield* courses.value
      .get({ lessonThreadId })
      .pipe(Effect.orElseSucceed(() => undefined));
    const pset = course?.position?.pset;
    if (pset === undefined || course?.problemSets?.[pset - 1]?.references === undefined)
      return undefined;
    if (!loading)
      return `Problem set ${pset}'s published references are saved now, so this verdict needs them. Call course_problems with the problem set this verdict grades, check your grade against what it returns, then send the verdict again ending with its cite line.`;
    return `The lesson is on problem set ${pset}, whose published reference is saved now, so this verdict is out of date. Call course_problems with the problem set this verdict grades, grade against its reference, then send the verdict again ending with its cite line.`;
  },
);

const LESSON_PLAN_HOW = `Call course_add now with a title and a plan of units, each with 2–4 sections ("Name: what it teaches") listing the ideas they need, built from the topic, depth, why and their answers. Every prerequisite the learner hasn't shown is its own earlier section, maths included (vectors and rotation before transforms). If teaching has already started, list what was taught as sections too (known is only for ideas shown in an opening-check answer, quoted; practised saves ideas they already passed a card on): the plan starts at its first section and moves on only after a passed card in each. Then teach section 1.1 from zero, headed with its number, before posting a card.`;
export const LESSON_PLAN_MISSING = `This lesson has no plan yet, so the learner can't see where they are. ${LESSON_PLAN_HOW}`;
export const LESSON_PLAN_NEEDS = `This lesson's plan doesn't list what each section needs, so missing prerequisites can't be checked. ${LESSON_PLAN_HOW} A plan that adds earlier sections means stepping back: say so plainly.`;

// APP-219: a lesson teaches through a plan the learner can see; a course lesson's course is its plan.
// APP-220: a plan made before sections listed their needs is re-made once, so prerequisites get checked.
const lessonPlanProblem = Effect.gen(function* () {
  const { caller } = yield* loadCaller().pipe(Effect.orElseSucceed(() => ({ caller: undefined })));
  if (caller?.tags?.includes("lesson") !== true || caller.sideChat !== undefined) return undefined;
  const courses = yield* Effect.serviceOption(CourseService.CourseService);
  if (Option.isNone(courses)) return undefined;
  const course = yield* courses.value
    .get({ lessonThreadId: caller.id })
    .pipe(Effect.orElseSucceed(() => undefined));
  if (course === undefined) return LESSON_PLAN_MISSING;
  const oldPlan =
    course.kind === "ours" &&
    course.units.some((unit) => unit.section !== undefined && unit.needs === undefined);
  return oldPlan ? LESSON_PLAN_NEEDS : undefined;
});

const refuseCardProblem = Effect.fn("quiz.refuseCardProblem")(function* (input: {
  readonly reply: string;
  readonly source: string;
  readonly purpose: CardPurpose | undefined;
  readonly answers: ReadonlyArray<string>;
  readonly blankAnswers?: ReadonlyArray<string>;
  readonly keyPoints?: ReadonlyArray<string>;
  readonly freeTextCard?: boolean;
  readonly number?: { readonly answer: number; readonly tolerance: number; readonly unit?: string };
  readonly quiz?: { readonly question: string; readonly wrongOptions: ReadonlyArray<string> };
  readonly question?: string;
  readonly terms?: ReadonlyArray<CardTerm>;
  readonly verdict: string | undefined;
  readonly explanation: string | undefined;
  /** The tutor's own shown text (lead, question, explanation), as sent. */
  readonly fields: ReadonlyArray<string | undefined>;
  /** Quiz options and wrong ideas: checked for unpaired $ only, since they state wrong ideas on purpose. */
  readonly options?: ReadonlyArray<string>;
}) {
  const planProblem = input.purpose === "opening-check" ? undefined : yield* lessonPlanProblem;
  if (planProblem !== undefined)
    return yield* new OrchestratorMcpFailure({ code: "invalid_request", message: planProblem });
  const staleReference = yield* referenceStillLoadingProblem(
    `${input.verdict ?? ""}\n${input.reply}`,
  );
  if (staleReference !== undefined)
    return yield* new OrchestratorMcpFailure({ code: "invalid_request", message: staleReference });
  const fieldProblem =
    [...input.fields, ...(input.options ?? [])]
      .map((field) => unpairedDollarProblem(field ?? ""))
      .find(Boolean) ?? (yield* partialSourceClaim(input.fields.join("\n"), [input.source]));
  if (fieldProblem !== undefined)
    return yield* new OrchestratorMcpFailure({ code: "invalid_request", message: fieldProblem });
  const check = Effect.gen(function* () {
    const shown = yield* readShownTutor;
    if (shown === undefined) return { shown, problem: undefined };
    let unknownNumber: { answer: number; tolerance: number } | undefined;
    let checksExplainBack = false;
    let afterOpeningCheck = false;
    let feedback = "";
    const answer = parseCardAnswer(shown.answeredCardText ?? "");
    const skipped = answer?.kind === "skipped";
    if (shown.answeredCardId !== undefined) {
      const { caller, threads } = yield* loadCaller();
      if (caller !== undefined) {
        const result = yield* threads.getTurnItem({
          threadId: caller.id,
          itemId: TurnItemId.make(shown.answeredCardId),
        });
        const item = result.item?.type === "dynamic_tool" ? result.item : undefined;
        const card = item === undefined ? undefined : lessonCardFromToolItem(item);
        if (card !== undefined) {
          feedback = [
            "explanation" in card ? card.explanation : undefined,
            ...("wrongOptions" in card ? card.wrongOptions.map((wrong) => wrong.wrongIdea) : []),
          ]
            .filter(Boolean)
            .join("\n");
        }
        if (
          skipped &&
          card !== undefined &&
          "number" in card &&
          card.number !== undefined &&
          !card.explanation
        )
          unknownNumber = { answer: card.number.answer, tolerance: card.number.tolerance };
        const purpose = (item?.input as { readonly purpose?: unknown } | null)?.purpose;
        afterOpeningCheck = purpose === "opening-check";
        if (!skipped && purpose === "explain-back" && caller.activeRunId) {
          const records = yield* threads.getProjectThreadRecords(
            { projectId: caller.projectId, threadId: caller.id },
            ["turnItems"],
            { turnItemRunIds: [...new Set([...shown.runIdsSinceAnswer, caller.activeRunId])] },
          );
          checksExplainBack = !records.turnItems.some(
            (turnItem) =>
              turnItem.type === "dynamic_tool" &&
              resolveT3McpToolId(turnItem.toolName) === "knowledge_map_mark_done" &&
              turnItem.status === "completed" &&
              !compactDynamicToolOutput(turnItem.output)?.isError,
          );
        }
      }
    }
    const problemInput = {
      ...input,
      shownBefore: shown.count,
      shownText: shown.text,
      answeredFeedback: feedback,
      earlierText: shown.earlierText,
      previousText: shown.previousText,
      recentText: shown.recentText,
      answeredCard: shown.answeredCard,
      lastMessage: shown.answeredCardText,
      visibleSinceLastUser: shown.visibleSinceLastUser,
      cardGraded: shown.answeredCard && cardAnswerGraded(shown.answeredCardText ?? ""),
      visibleSinceAnswer: shown.visibleSinceAnswer,
      checksExplainBack,
      afterOpeningCheck,
      ...(unknownNumber === undefined ? {} : { unknownNumber }),
    };
    return {
      shown,
      problem: cardReplyProblem(problemInput),
    };
  }).pipe(Effect.orElseSucceed(() => ({ shown: undefined, problem: undefined })));
  // Claude's text before a card is committed when the card's tool_use frame arrives, racing this
  // call, so look once more before refusing.
  const first = yield* check;
  const { shown, problem } =
    first.problem === undefined ? first : yield* Effect.andThen(Effect.sleep("1 second"), check);
  if (problem !== undefined) {
    return yield* new OrchestratorMcpFailure({ code: "invalid_request", message: problem });
  }
  return shown;
});

// A verdict already shown as text isn't repeated on the card.
const shownCardText = (
  input: {
    readonly reply: string;
    readonly source: string;
    readonly verdict?: string | undefined;
    readonly terms: ReadonlyArray<CardTerm>;
  },
  shown:
    | {
        readonly visibleSinceAnswer: boolean;
        readonly text: string;
        readonly earlierText: string;
        readonly answeredCard: boolean;
        readonly answeredCardText: string | undefined;
      }
    | undefined,
  card: LessonCard,
) => {
  const verdict =
    shown?.answeredCard && cardAnswerGraded(shown.answeredCardText ?? "")
      ? stripLeadingCardGrade(input.verdict ?? "")
      : input.verdict;
  // After a sent why, only what it didn't say, such as an explain-back correction (APP-190).
  const shownVerdict = shown?.visibleSinceAnswer
    ? withoutShownVerdictSentences(verdict ?? "", shown.text).trim() || undefined
    : verdict;
  // Typeset after the glosses, so they still find F_N or T_max, and over the folded verdict too.
  const fold = (reply: string) =>
    withBareMathSymbols(foldCardReply(reply, input.source, shownVerdict));
  const reply = withoutShownParagraphs(input.reply, shown?.text ?? "");
  const withMeanings = fold(
    withTermMeanings({
      reply,
      terms: input.terms,
      around: [
        shown?.text ?? "",
        input.verdict ?? "",
        card.question,
        ...("wrongOptions" in card
          ? [card.answer, ...card.wrongOptions.map((option) => option.option)]
          : []),
      ].join("\n"),
      earlier: shown?.earlierText ?? "",
      answers: lessonCardAnswers(card),
    }),
  );
  // Clients drop a card whose reply is over the cap, so a long card goes without the meanings.
  const glossedReply = withMeanings.length > MAX_REPLY ? fold(reply) : withMeanings;
  if (card.explanation === undefined) return { reply: glossedReply };
  // Signs in the box's explanation (≈ × ÷) went unexplained (walk r21 math).
  const explanation = withTermMeanings({
    reply: withBareMathSymbols(card.explanation),
    terms: [],
    // Only the explanation's own signs; the reply, question and lesson count as already shown.
    around: "",
    earlier: [shown?.earlierText ?? "", shown?.text ?? "", card.question, glossedReply].join("\n"),
    answers: lessonCardAnswers(card),
  });
  const explained = { ...card, explanation };
  const valid = "wrongOptions" in card ? readQuizCard(explained) : readQuestionCard(explained);
  return {
    reply: glossedReply,
    explanation: valid === undefined ? card.explanation : explanation,
  };
};

const skippedCardNotice = (shown: { readonly skippedCardId: string | undefined } | undefined) =>
  shown?.skippedCardId === undefined
    ? undefined
    : "An older open card was closed as skipped by the learner's free message. Do not point back to that card; re-ask it as a new card if it is still needed.";

// "10,000" is one number; split, its "000" matched "100,000" in a picture (walk r19b math).
const withoutThousandsCommas = (text: string) => text.replace(/(?<=\d),(?=\d{3}(?!\d))/gu, "");

const THEME_BOOTSTRAP_SCRIPT =
  /<script>\(function\(\)\{var s=document\.getElementById\("t3-theme"\)[\s\S]*?<\/script>/u;

const CAPPED_STORED_TEXT = /\n\[\d+ characters removed\]\n/u;

const UNREADABLE_PICTURE_CONTENT =
  /<(?:script|canvas|img|image|object|embed|iframe|video)\b|url\(\s*['"]?(?!#)/iu;

const statesShortAnswer = (text: string, answer: string) => {
  const wanted = answer.trim().replace(/[−–]/gu, "-");
  return (
    wanted.length > 0 &&
    wanted.length < 3 &&
    new RegExp(
      `(?<![\\p{L}\\p{N}_])${wanted.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?![\\p{L}\\p{N}_])`,
      "iu",
    ).test(text.replace(/[−–]/gu, "-"))
  );
};

const statesNumber = (text: string, value: string) => {
  if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/u.test(value)) return false;
  return new RegExp(
    // `-` needs no escape outside a class, and `\-` is an invalid escape under /u.
    `(?<![\\p{L}\\p{N}_])${value.replace(/\./gu, "\\.")}(?![\\p{L}\\p{N}_])`,
    "u",
  ).test(withoutThousandsCommas(text.replace(/[−–]/gu, "-")));
};

const decimals = (value: string) => value.split(".")[1]?.length ?? 0;

const pictureNumberWithinTolerance = (text: string, answer: number, tolerance: number) => {
  const numbers = withoutThousandsCommas(text.replace(/[−–]/gu, "-")).match(
    /-?(?:\d+\.\d+|\d{3,}|\.\d+)/gu,
  );
  // Compared at the shorter precision, so either side may be the rounded one (0.24 for a 0.2404
  // key, 20.09 for 20.1), but a 0.31 probability isn't a 0.333 answer (walk r21 math).
  return numbers?.find((number) => {
    const digits = Math.min(decimals(number), decimals(String(answer)));
    return (
      Math.abs(Number(number) - answer) <= Math.max(tolerance, 1e-9) &&
      Number(Number(number).toFixed(digits)) === Number(answer.toFixed(digits))
    );
  });
};

const checkEarlierPictures = Effect.fn("quiz.checkEarlierPictures")(function* (
  card: ReturnType<typeof readQuestionCard> | ReturnType<typeof readQuizCard>,
  runIdsSinceAnswer: ReadonlyArray<RunId> = [],
) {
  const context = yield* loadCaller();
  if (card === undefined || context.caller === undefined) return false;
  const runIds = [
    ...new Set([...runIdsSinceAnswer, context.caller.activeRunId].flatMap((id) => id ?? [])),
  ];
  if (runIds.length === 0) return false;
  const htmlRender = yield* Effect.serviceOption(HtmlRender.HtmlRender).pipe(
    Effect.map(Option.getOrUndefined),
  );
  if (htmlRender === undefined) return false;
  const records = yield* context.threads
    .getProjectThreadRecords(
      { projectId: context.caller.projectId, threadId: context.caller.id },
      ["turnItems"],
      { turnItemRunIds: runIds },
    )
    .pipe(Effect.orElseSucceed(() => undefined));
  if (records === undefined) return false;
  // undefined = a picture this check can't read (an animation, or one still being drawn).
  const pictures = records.turnItems.flatMap((item) => {
    if (item.type !== "dynamic_tool") return [];
    const tool = resolveT3McpToolId(item.toolName);
    if (tool !== "html_render" && tool !== "animation_render") return [];
    if (item.status === "failed") return [];
    const reference = htmlRenderFromToolItem(item);
    // A picture still being drawn shows moments later; a failed one never does.
    const storedHtml =
      typeof (item.input as { readonly html?: unknown } | null)?.html === "string"
        ? (item.input as { readonly html: string }).html
        : undefined;
    // Storage keeps only both ends of a long input, which is not the page the learner sees.
    const inputHtml =
      storedHtml === undefined || CAPPED_STORED_TEXT.test(storedHtml) ? undefined : storedHtml;
    const tagged =
      reference?.forCard !== undefined ||
      (item.input as { readonly forCard?: unknown } | null)?.forCard !== undefined;
    return [
      {
        reference: tool === "html_render" && item.status === "completed" ? reference : undefined,
        inputHtml,
        tagged,
      },
    ];
  });
  if (pictures.length === 0) return true;
  let checked = true;
  for (const { reference: picture, inputHtml, tagged } of pictures) {
    if (picture === undefined && inputHtml === undefined) {
      if (!tagged) checked = false;
      continue;
    }
    const html =
      inputHtml ??
      (picture === undefined
        ? undefined
        : yield* htmlRender
            .readPublished(picture.attachmentId)
            .pipe(Effect.orElseSucceed(() => undefined)));
    const source = html?.replace(THEME_BOOTSTRAP_SCRIPT, "");
    // Script-drawn labels are read from the text publish captured after the scripts ran.
    const rendered =
      picture !== undefined &&
      source !== undefined &&
      /<script\b/iu.test(source) &&
      !UNREADABLE_PICTURE_CONTENT.test(source.replace(/<script\b[\s\S]*?<\/script\s*>/giu, ""))
        ? yield* htmlRender
            .readPublishedText(picture.attachmentId)
            .pipe(Effect.orElseSucceed(() => undefined))
        : undefined;
    // Canvas- and image-drawn labels never reach the markup this check reads; publish adds a theme
    // bootstrap script to every page, and SVG markers use url(#id), neither draws text.
    const readable =
      rendered ??
      (source !== undefined && !UNREADABLE_PICTURE_CONTENT.test(source) ? html : undefined);
    if (readable === undefined) {
      if (!tagged) checked = false;
      continue;
    }
    const text = rendered ?? stripHtmlText(readable);
    const number = "number" in card ? card.number : undefined;
    // Single digits are axis ticks and step numbers far more often than the answer.
    const answer =
      (number === undefined
        ? undefined
        : pictureNumberWithinTolerance(text, number.answer, number.tolerance)) ??
      lessonCardAnswers(card).find(
        (candidate) =>
          (statesAnswer(readable, candidate) &&
            !(
              "wrongOptions" in card &&
              card.wrongOptions.every((wrong) => statesAnswer(readable, wrong.option))
            )) ||
          ("keyPoints" in card &&
            card.keyPoints?.includes(candidate) === true &&
            answerIsRestated(text, candidate)) ||
          (candidate.replace(/^-/u, "").length >= 2 && statesNumber(text, candidate)),
      ) ??
      ("keyPoints" in card && card.keyPoints !== undefined
        ? keyPointFormula(text, card.question, card.keyPoints)
        : undefined);
    // Too short to refuse on (ticks, step numbers, symbols), but not proven absent either. A bare
    // digit is an axis tick; only "= 1" or "≈ 1" may state it (walk r20 phys).
    if (
      answer === undefined &&
      lessonCardAnswers(card).some((candidate) => {
        if (!statesShortAnswer(text, candidate)) return false;
        const digit = candidate.trim().replace(/[−–]/gu, "-");
        return (
          !/^-?\d$/u.test(digit) ||
          new RegExp(`(?:=|≈|:)\\s*${digit}(?![\\d\\p{L}_])`, "u").test(text.replace(/[−–]/gu, "-"))
        );
      })
    ) {
      if (!tagged) checked = false;
      continue;
    }
    if (answer !== undefined) {
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: `This card is refused because an earlier picture shows its answer ("${answer}"). Ask something the picture does not show.`,
      });
    }
  }
  return checked;
});

const handlers = {
  quiz_card: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const reply = foldCardReply(input.reply, input.source, input.verdict);
      const card = readQuizCard({ ...input, reply });
      const problem =
        card === undefined
          ? "Invalid quiz card: provide 2–4 wrong options and all required bounded fields."
          : quizCardProblem(card);
      if (problem !== undefined || card === undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: problem ?? "Invalid quiz card.",
        });
      }
      const shown = yield* refuseCardProblem({
        reply: input.reply,
        source: input.source,
        purpose: input.purpose,
        verdict: input.verdict,
        answers: lessonCardAnswers(card),
        question: card.question,
        terms: input.terms,
        explanation: card.explanation,
        quiz: {
          question: card.question,
          wrongOptions: card.wrongOptions.map((wrong) => wrong.option),
        },
        fields: [input.reply, input.verdict, card.question, card.explanation],
        options: [
          card.answer,
          ...card.wrongOptions.flatMap((wrong) => [wrong.option, wrong.wrongIdea]),
        ],
      });
      const picturesChecked = yield* checkEarlierPictures(card, shown?.runIdsSinceAnswer);
      return {
        quizCard: {
          ...card,
          ...shownCardText(input, shown, card),
          ...(picturesChecked === true ? { picturesChecked: true as const } : {}),
        },
        message: [QUIZ_CARD_SHOWN, skippedCardNotice(shown)].filter(Boolean).join("\n"),
      };
    }),
  ),
  question_card: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const reply = foldCardReply(input.reply, input.source, input.verdict);
      const card = readQuestionCard({ ...input, reply });
      if (card === undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "Invalid question card: provide a non-empty question of at most 2000 characters; for blanks, provide one entry per ___ in the question and list every accepted answer; for number, provide answer and tolerance ≥ 0; do not provide both; keep reply under 2000 characters, source under 500, and the whole card under about 7 KB.",
        });
      }
      if (
        (card.number !== undefined || card.blanks !== undefined) &&
        card.explanation === undefined
      ) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "Add explanation: why the answer holds, in a few short plain steps; the card shows it the moment the learner answers.",
        });
      }
      if (
        card.number === undefined &&
        card.blanks === undefined &&
        card.explanation !== undefined
      ) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "explanation goes only with number or blanks; leave it out for a free-text card.",
        });
      }
      const { caller } = yield* loadCaller();
      if (
        card.number === undefined &&
        card.blanks === undefined &&
        card.keyPoints === undefined &&
        input.purpose !== "opening-check" &&
        (caller?.tags?.includes("lesson") === true || caller?.sideChat !== undefined)
      ) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Add keyPoints: 1–3 plain sentences that a right free-text answer must make.",
        });
      }
      const shown = yield* refuseCardProblem({
        reply: input.reply,
        source: input.source,
        purpose: input.purpose,
        verdict: input.verdict,
        answers: lessonCardAnswers(card),
        blankAnswers: card.blanks?.flatMap((blank) => blank.answers) ?? [],
        ...(card.number === undefined ? {} : { number: card.number }),
        question: card.question,
        terms: input.terms,
        ...(card.keyPoints === undefined ? {} : { keyPoints: card.keyPoints }),
        freeTextCard: card.number === undefined && card.blanks === undefined,
        explanation: card.explanation,
        fields: [input.reply, input.verdict, card.question, card.explanation],
      });
      const picturesChecked = yield* checkEarlierPictures(card, shown?.runIdsSinceAnswer);
      return {
        questionCard: {
          ...card,
          ...shownCardText(input, shown, card),
          ...(picturesChecked === true ? { picturesChecked: true as const } : {}),
        },
        message: [QUESTION_CARD_SHOWN, skippedCardNotice(shown)].filter(Boolean).join("\n"),
      };
    }),
  ),
  card_regrade: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { caller, projection } = yield* readThread(undefined, ["messages", "turnItems"], {
        turnItemTypes: ["dynamic_tool"],
        turnItemStatuses: ["completed"],
      });
      if (caller?.tags?.includes("lesson") !== true && caller?.sideChat === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Card regrade is only available in lesson threads and side chats.",
        });
      const item = projection.turnItems.find(
        (candidate) =>
          candidate.type === "dynamic_tool" &&
          lessonCardFromToolItem(candidate) !== undefined &&
          (candidate.id === input.cardId || candidate.id.endsWith(`:native-item:${input.cardId}`)),
      );
      if (item === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "No card with that id in this thread. Use the id from the learner's (card <id>).",
        });
      const answer = projection.messages.findLast((message) => {
        const id = message.role === "user" ? cardAnswerId(message.text) : undefined;
        return id !== undefined && (id === item.id || item.id.endsWith(`:native-item:${id}`));
      });
      if (answer === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "The learner hasn't answered that card, so there is no grade to fix.",
        });
      // Earlier regrades of this card count: the card shows them, not the learner's message.
      const shownAnswer = projection.turnItems.reduce((text, prior) => {
        const regrade = prior.type === "dynamic_tool" ? cardRegradeFromToolItem(prior) : undefined;
        return regrade?.cardItemId === item.id ? regradedCardAnswer(text, regrade.outcome) : text;
      }, withoutCardAnswerTag(answer.text));
      const parsed = parseCardAnswer(shownAnswer);
      if (parsed?.kind === "skipped" && parsed.withdrawn === true)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "That card is already withdrawn.",
        });
      const wrongBlanks =
        parsed?.kind === "blanks" ? parsed.answers.filter((entry) => entry.grade === "wrong") : [];
      if (input.outcome === "right" && wrongBlanks.length > 1)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "More than one blank is graded wrong, and right would mark them all right. If the card's key was wrong, use outcome void; otherwise say in your text which answer was right.",
        });
      const gradedWrong =
        wrongBlanks.length > 0 ||
        ((parsed?.kind === "quiz" || parsed?.kind === "number") && parsed.grade === "wrong");
      if (input.outcome === "right" && !gradedWrong)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "That answer isn't graded wrong, so there is nothing to mark right. If the card itself was wrong, use outcome void.",
        });
      return {
        regradedCard: { cardItemId: item.id, outcome: input.outcome },
        message: cardRegradedMessage(input.outcome),
      };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof QuizToolkit.tools>;

export const layer = McpToolAccess.toLayer(QuizToolkit, handlers);

export { cardRegradedMessage, QUESTION_CARD_SHOWN, QUIZ_CARD_SHOWN };
