import { describe, expect, it } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import { parseMarkdownWithMath } from "./markdownMath.ts";
import {
  type CardTerm,
  answeredCardAnswers,
  cardAnswerDisplayText,
  cardAnswerGraded,
  withCardGradeNote,
  lessonCardAnswers,
  openLessonCardItemId,
  statesAnswer,
  hasUnrenderedPictureMath,
  withoutShownParagraphs,
  withoutShownVerdictSentences,
  cardReplyProblem,
  claimCitedPaths,
  commandReads,
  partialSourceClaimProblem,
  unpairedDollarProblem,
  explainBackClaimsProblem,
  explainBackCopyProblem,
  explainBackRetestProblem,
  foldCardReply,
  keyPointFormula,
  MIN_CARD_REPLY_CHARS,
  blankAnswerRight,
  regradedCardAnswer,
  applyCardRegrade,
  WITHDRAWN_CARD_LABEL,
  parseCardAnswer,
  blanksAnswerMessage,
  cardAnswerMessage,
  lessonAnswerProgressStage,
  lessonAnswerRun,
  numberAnswerMessage,
  numberAnswerExpected,
  numberAnswerRight,
  questionCardUnknownMessage,
  quizAnswerGrade,
  quizAnswerMessage,
  quizCardProblem,
  quizRevealWrongIdeas,
  readQuizCard,
  readQuestionCard,
  parseNumberAnswer,
  shuffledQuizOptions,
  stripLeadingCardGrade,
  type QuizCard,
  withTermMeanings,
  withBareMathSymbols,
} from "./quizCard.ts";

describe("walk r23 lesson guards", () => {
  const base = { reply: "Set up a fresh case.", shownBefore: 250 };

  it("refuses a free-text card whose lead shows a keyPoint's formula (phys card 17)", () => {
    const card = {
      ...base,
      freeTextCard: true,
      question: "Find $v_c(t)$ and $x_c(t)$ for both phases.",
      keyPoints: [
        "For 0 < t < t1: v_c = v0 and x_c = v0 t",
        "For t1 < t < t2: v_c = v0 - (c/2)(t - t1)^2, and x_c = v0 t1 + v0 (t - t1) - (c/6)(t - t1)^3",
      ],
    };
    expect(
      cardReplyProblem({
        ...card,
        reply: "Work in plain text, for example `v0 - (c/2)(t - t1)^2`, and show both phases.",
      }),
    ).toMatch(/shows its answer \("v0 - \(c\/2\)\(t - t1\)\^2"/u);
    expect(
      cardReplyProblem({
        ...card,
        reply: "Integrate once more: the braking term gains `(t - t1)^3`.",
      }),
    ).toBeUndefined();
    // A card asking why a formula holds shows that formula in its question.
    expect(
      cardReplyProblem({
        ...base,
        reply: "Here $v = v_0 + a t$ again, for a car speeding up steadily.",
        question: "Why does $v = v_0 + a t$ need the acceleration to stay the same?",
        keyPoints: ["v = v0 + a t, because a adds the same speed each second"],
      }),
    ).toBeUndefined();
  });

  it("refuses symbolic format examples even with renamed letters (walk r27 phys)", () => {
    const base = {
      reply:
        "Write your answer as formulas for each interval, in plain text if that's easier (e.g. `v0 - c*(t - t1)^2`).",
      question: "Find the velocity.",
      keyPoints: ["v_c(t) = v_0 - (c/2)(t - t_1)^2 for t_1 < t < t_2"],
      shownBefore: 250,
    };
    expect(cardReplyProblem(base) ?? "").toMatch(/format example.*v0 - c\*\(t - t1\)\^2/u);
    for (const example of ["k*(m+1)^3", "k/(3*m)", "k^2/(3*m)", "k+1"]) {
      for (const marker of ["e.g.", "for example", "for instance", "such as"]) {
        for (const written of [example, `\`${example}\``]) {
          const reply = `Write in plain text, ${marker} ${written}.`;
          expect(cardReplyProblem({ ...base, reply })).toMatch(/format example/u);
          expect(cardReplyProblem({ ...base, verdict: reply, reply: "A fresh case." })).toMatch(
            /format example/u,
          );
          // Sent text can't be dropped, so only the lead is checked.
          expect(
            cardReplyProblem({ ...base, shownText: reply, reply: "A fresh case." }) ?? "",
          ).not.toMatch(/format example/u);
        }
      }
    }
    expect(
      cardReplyProblem({
        ...base,
        reply: "Use e.g. `k+1`.",
        question: "Why does k+1 have this form?",
      }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({ ...base, reply: "Use e.g. `k+1`.", keyPoints: ["a = 3"] }),
    ).toBeUndefined();
    // A worked example in teaching isn't a typing format.
    for (const reply of [
      "Problems of this type come up often. For example, v = 3 + 2t gives a straight line.",
      "Type your answer below. Remember, for example, that a = F/m from before.",
    ])
      expect(cardReplyProblem({ ...base, reply }) ?? "").not.toMatch(/format example/u);
    expect(
      cardReplyProblem({
        ...base,
        reply: "Now a case with friction.",
        shownText:
          "Friction subtracts from the push. For example, with no friction the acceleration is just F/m.",
        keyPoints: ["a = (F - f)/m"],
      }) ?? "",
    ).not.toMatch(/format example/u);
    expect(
      cardReplyProblem({
        ...base,
        reply: "Give a formula (e.g. `k*(m+1)`) in plain text.",
      }) ?? "",
    ).toMatch(/format example/u);
    expect(
      cardReplyProblem({
        ...base,
        reply: "Give the value (e.g. `2T`) in plain text.",
      }) ?? "",
    ).not.toMatch(/format example/u);
    expect(
      cardReplyProblem({
        ...base,
        reply: "Give a in terms of h and T only. Plain text is fine (e.g. `h/(2T^2)` style).",
        keyPoints: ["a = h/(5T^2)"],
      }),
    ).toMatch(/format example.*h\/\(2T\^2\)/u);
  });

  // Walks r25 and r26 forces: the box divided by m; the lesson showed only F_net = m a.
  it("refuses an explanation that divides out a product the lesson only multiplied", () => {
    const base = {
      reply: "A fresh force case.",
      shownBefore: 250,
      earlierText: String.raw`$$F_{\text{net}} = m\,a$$`,
    };
    for (const explanation of [
      String.raw`6. $a = F_{\text{net}} / m = 12.9 / 4.0 \approx 3.21$ m/s².`,
      String.raw`Acceleration: $a = F_{\text{net}} \div m \approx 7.2 \div 2.0 \approx 3.6$ m/s².`,
      String.raw`Net force: $25.2 - 9.0 \approx 16.2$ N. Then $a = 16.2 / 4.0 \approx 4.05$ m/s².`,
      String.raw`Then $a \approx (25.2 - 9.0) / 4.0 \approx 4.05$ m/s².`,
    ])
      expect(cardReplyProblem({ ...base, explanation })).toMatch(
        /gets a by dividing.*only inside F_net = m a.*like a = F_net\/m/u,
      );
    const explanation = String.raw`Then $a = 16.2 / 4.0 \approx 4.05$ m/s².`;
    for (const shownText of [
      String.raw`So $a = \frac{F_{\text{net}}}{m}$.`,
      "Worked: $a = 12.9 / 4.0 ≈ 3.2$ m/s².",
      "To get a, you undo the times-mass.",
      "So a equals F_net divided by m.",
    ])
      expect(cardReplyProblem({ ...base, shownText, explanation }) ?? "").not.toMatch(/dividing/u);
    expect(
      cardReplyProblem({ ...base, earlierText: "$W = m g$", explanation: "$W = m g = 39.2$" }) ??
        "",
    ).not.toMatch(/dividing/u);
    expect(cardReplyProblem({ ...base, purpose: "opening-check", explanation }) ?? "").not.toMatch(
      /dividing/u,
    );
    // m sits in two shown products, so which one "m = 50 / 10" undoes can't be told.
    const mass = String.raw`Mass: $m = 50 / 10 = 5$ kg.`;
    expect(
      cardReplyProblem({ ...base, shownText: String.raw`$W = m\,g$`, explanation: mass }) ?? "",
    ).not.toMatch(/dividing/u);
    expect(
      cardReplyProblem({ ...base, earlierText: String.raw`$W = m\,g$`, explanation: mass }),
    ).toMatch(/gets m by dividing.*like m = W\/g/u);
  });

  it("refuses a derivative, factoring or rearranging step no visible text taught", () => {
    const defined = String.raw`That limit is the **derivative** of $x$ with respect to $t$, written $dx/dt$. So velocity is the slope of the position–time graph at that instant, and you can get its component $v_x = dx/dt$ with the ordinary rules of differentiation.`;
    const card9 = {
      ...base,
      earlierText: String.raw`$$\vec v(t) = \lim_{\Delta t \to 0} \frac{x(t+\Delta t) - x(t)}{\Delta t}\,\hat i = \frac{dx}{dt}\,\hat i$$ ${defined}`,
      explanation:
        "The velocity is the slope at that instant: $v_x = dx/dt = 2t - 6$, which at $t = 2$ s is $-2$ m/s.",
    };
    expect(cardReplyProblem(card9)).toMatch(/uses a derivative rule/u);
    expect(cardReplyProblem({ ...card9, purpose: "opening-check" })).toBeUndefined();
    // A free-text card's worked keyPoint counts; keyPoints and options in prose don't.
    expect(
      cardReplyProblem({
        ...card9,
        explanation: undefined,
        keyPoints: ["v_x = dx/dt = 2t - 6, so -2 m/s at t = 2 s"],
      }),
    ).toMatch(/uses a derivative rule/u);
    expect(
      cardReplyProblem({
        ...base,
        keyPoints: [
          "Isolating the sensor's return keeps motor current out of it.",
          "The gate differentiates a check that works from one that passes everything.",
          "Cosmetic checks are factored in with a small weight.",
          "It has to solve the routing for every net.",
        ],
        answers: ["The router rearranged the vias"],
        quiz: { question: "What changed?", wrongOptions: ["Nothing"] },
      }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        ...card9,
        earlierText: String.raw`Use the power rule: the derivative of $t^n$ is $n\,t^{n-1}$, and constant factors just ride along.`,
      }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        ...base,
        explanation: "$t^2 - 4t + 3 = (t-1)(t-3)$, which is zero at $t = 1$ s and $t = 3$ s.",
      }),
    ).toMatch(/uses factoring a quadratic/u);
    expect(
      cardReplyProblem({
        ...base,
        reply:
          "Work out which band that score puts it in, then work backwards to its share of checks met.",
        explanation: String.raw`That's below 0.25, so the run is in the dead band, where $r = 0.01 + 0.24\,Q$. Working backwards: $Q = (0.243 - 0.01) / 0.24 \approx 0.97$.`,
      }),
    ).toMatch(/uses solving for an unknown/u);
    expect(
      cardReplyProblem({
        ...base,
        explanation: String.raw`At the moment it starts to slide, static friction is at its limit and only just matches the downhill piece: \(\mu_s \, mg\cos 31° = mg\sin 31°\). The $mg$ is on both sides, so it cancels, which is why the mass doesn't matter: $\mu_s = \sin 31° \div \cos 31° = 0.515 \div 0.857 \approx 0.60$.`,
      }),
    ).toMatch(/uses solving for an unknown/u);
    expect(
      cardReplyProblem({
        ...base,
        explanation:
          "The rope's tension is the same on both sides of the pulley, so each side holds 49 N.",
      }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        ...base,
        earlierText: "To isolate a factor, divide both sides by m.",
        explanation: String.raw`At the moment it starts to slide, static friction is at its limit and only just matches the downhill piece: $\mu_s \, mg\cos 31° = mg\sin 31°$. The $mg$ is on both sides, so it cancels, which is why the mass doesn't matter: $\mu_s = \sin 31° \div \cos 31° = 0.515 \div 0.857 \approx 0.60$.`,
      }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        ...base,
        reply: String.raw`If $t^2$ equals some number $c$, then $t$ is the **square root** of $c$, written $\sqrt{c}$.`,
        explanation: String.raw`So solve $1.25 - 5.0\,t^2 = 0$, which gives $t^2 = 0.25$ and $t = \sqrt{0.25} = 0.5$ s.`,
      }),
    ).toBeUndefined();
  });

  it("refuses an unpaired $ outside code (math line 195)", () => {
    expect(
      unpairedDollarProblem(
        "The gap alone is enough because dividing each score by $T$ also divides the distance between them by $T`, and the distance is all softmax looks at.",
      ),
    ).toMatch(/unpaired \$ near ".*by \$T`/u);
    expect(unpairedDollarProblem("Set $a$, a stray ` then $b$ and $c.")).toMatch(/unpaired/u);
    expect(
      unpairedDollarProblem(
        "It costs \\$5. Run `echo $HOME`.\n```\nexport A=$B\n```\n$$x^2$$ and $y$.",
      ),
    ).toBeUndefined();
  });

  it("refuses a never/nothing claim citing a file read only in part (cw2 line 576)", () => {
    const paths = claimCitedPaths(
      "**Nothing in the gate reads the prompt.**\n\n*Sources: `validation/CHECKLIST.md` items 1-4 (what the gate tests), e.g. the reference board; `pages/eearena/copy/research.py`.*",
    );
    expect(paths).toEqual(["validation/CHECKLIST.md", "pages/eearena/copy/research.py"]);
    const sed = commandReads("cd /w && sed -n 1,70p validation/CHECKLIST.md");
    expect(partialSourceClaimProblem(paths, sed)).toMatch(/read only part of it/u);
    expect(
      partialSourceClaimProblem(paths, [{ text: "/w/validation/CHECKLIST.md", partial: true }]),
    ).toMatch(/read only part of it/u);
    expect(
      partialSourceClaimProblem(paths, [...sed, ...commandReads("cat /w/validation/CHECKLIST.md")]),
    ).toBeUndefined();
    expect(
      partialSourceClaimProblem(paths, commandReads("sed -n 1,70p myvalidation/CHECKLIST.md")),
    ).toBeUndefined();
    expect(claimCitedPaths("The gate reads `validation/CHECKLIST.md`.")).toEqual([]);
  });
});

describe("walk r25 lesson guards", () => {
  const base = { reply: "Set up a fresh case.", shownBefore: 250 };

  it("does not gloss a hidden answer term absent from the card (walk r27 phys P2a)", () => {
    const reply = "Sketch the velocity-time graph for the full motion.";
    const term = {
      term: "trapezoid",
      meaning: "a four-sided shape with two parallel sides, here the flat top and the time axis",
    };
    expect(
      withTermMeanings({
        reply,
        terms: [term],
        around: "What shape does the graph make?",
        answers: [],
        earlier: "An earlier unit mentioned a trapezoid.",
      }),
    ).toBe(reply);
    for (const around of ["Choose a trapezoid.", "Choose a quadrilateral."]) {
      expect(
        withTermMeanings({
          reply,
          terms: [{ ...term, term: "trapezoid (quadrilateral)" }],
          around,
          answers: [],
        }),
      ).toContain(term.meaning);
    }
  });

  it("refuses an untaught trend and a copied conclusion (walk r26/r27)", () => {
    const quiz = {
      quiz: {
        question: "As the ramp is tilted steeper, what happens to the two pieces?",
        wrongOptions: ["same"],
      },
      question: "As the ramp is tilted steeper, what happens to the two pieces?",
      answers: ["Along-the-slope piece grows; into-the-ramp piece shrinks"],
      reply: "Now imagine the same block while someone slowly tilts the ramp steeper and steeper.",
      shownBefore: 250,
    };
    expect(cardReplyProblem(quiz)).toMatch(/prediction card asks how a quantity changes/u);
    expect(
      cardReplyProblem({ ...quiz, reply: "Now make a prediction about the same block." }),
    ).toBeUndefined();
    expect(cardReplyProblem({ ...quiz, reply: "Guessing is fine." })).toBeUndefined();
    expect(cardReplyProblem({ ...quiz, purpose: "opening-check" })).toBeUndefined();
    expect(
      cardReplyProblem({
        ...quiz,
        reply: "Compare the two pieces after the tilt.",
        shownText: "As theta grows, the along piece gets bigger and the into piece gets smaller.",
      }),
    ).toBeUndefined();
    // Walk r26's wording, and a change the question doesn't call a trend.
    const r26 =
      "A block sits on a ramp, and you tilt the ramp steeper and steeper. The block's weight itself doesn't change. What happens to the two pieces of its weight?";
    expect(cardReplyProblem({ ...quiz, question: r26 })).toMatch(/prediction card/u);
    expect(
      cardReplyProblem({
        ...quiz,
        question: "How does friction change if the block is twice as heavy?",
      }),
    ).toBeUndefined();
    const copied = {
      ...quiz,
      question:
        "You're running GRPO on a small model with 8 rollouts per prompt at T = 1.2. Which change fits this run best after rollouts start fine then pick up stray symbols?",
      quiz: { question: "Which change fits this run best?", wrongOptions: ["raise T"] },
      shownText: "> - Rollouts that start fine then derail: T is too high for this model.",
    };
    expect(cardReplyProblem(copied)).toMatch(/restates a conclusion from the bullet/u);
    expect(cardReplyProblem({ ...copied, purpose: "explain-back" }) ?? "").not.toMatch(
      /restates a conclusion/u,
    );
    // Only a bullet states a looked-up conclusion; the same words in a paragraph pass.
    expect(
      cardReplyProblem({
        ...copied,
        shownText: "Rollouts that start fine then derail: T is too high for this model.",
      }),
    ).toBeUndefined();
    expect(cardReplyProblem({ ...copied, shownText: "> - The run is noisy." })).toBeUndefined();
  });

  it("refuses a complementary-angle step no visible text taught (forces)", () => {
    const card = {
      ...base,
      earlierText:
        "A surface always pushes out of itself, at a right angle (90°) to its own surface.",
      explanation:
        "On a flat surface $F_N$ points straight up: 90° from the ground. $F_N$ stays locked at a right angle to the surface, so when the surface tilts 25°, the arrow leans over by the same 25°. That leaves $90° - 25° = 65°$ between $F_N$ and the ground.",
    };
    expect(cardReplyProblem(card)).toMatch(/uses subtracting an angle from 90°/u);
    for (const taught of [
      "The gap is 90° − 25°.",
      "So the angle is 90 − θ.",
      "It makes 90 minus θ with the ground.",
      "The two pieces always add up to 90°.",
      "The two angles are complementary.",
    ])
      expect(
        cardReplyProblem({ ...card, earlierText: `${card.earlierText} ${taught}` }),
      ).toBeUndefined();
    for (const explanation of [String.raw`The angle is $90^\circ - \theta$.`, "90 − 25° = 65°"])
      expect(cardReplyProblem({ ...base, explanation })).toMatch(/complementary/u);
    expect(cardReplyProblem({ ...base, explanation: "90 - 60 = 30 s left." })).toBeUndefined();
  });

  it("refuses cancelling a common factor no visible text taught (math)", () => {
    const card = {
      ...base,
      earlierText: "Softmax divides each token's exp by the sum of all the exps.",
      explanation:
        "Adding 10 to a logit multiplies its exp by $e^{10}$ (about 22,000). Every token's exp gets that same factor, so the top and bottom of the softmax fraction are both multiplied by it, and it cancels.",
    };
    expect(cardReplyProblem(card)).toMatch(/uses cancelling a common factor/u);
    expect(
      cardReplyProblem({
        ...card,
        earlierText: `${card.earlierText} A factor on both top and bottom cancels.`,
      }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        ...base,
        explanation:
          "The side pushes cancel; the top and bottom ones don't, so there is a net upward force.",
      }),
    ).toBeUndefined();
  });

  it("refuses an explanation naming an idea no visible text taught (cw2)", () => {
    const card = {
      ...base,
      explanation:
        "Each count is long-run rate plus luck. The rules kept tasks where the counts were low … Fresh runs don't carry that luck, so on average the kept tasks' counts drift up toward the models' true rates. This is called regression to the mean. It doesn't mean every task goes up, only the average.",
    };
    expect(cardReplyProblem(card)).toBe(
      `This card's explanation names "regression to the mean", an idea no visible text has taught the learner yet (a picture's labels and your thinking don't count). Teach it in words first, in reply or with send_to_user, then call the card again.`,
    );
    expect(
      cardReplyProblem({ ...card, earlierText: "That drift is Regression to the Mean." }),
    ).toBeUndefined();
    expect(cardReplyProblem({ ...card, purpose: "opening-check" })).toBeUndefined();
    expect(
      cardReplyProblem({ ...base, explanation: "That's called **the base rate**, and it's 2%." }),
    ).toMatch(/names "the base rate"/u);
    expect(
      cardReplyProblem({
        ...base,
        earlierText: "A base rate of 2% means 2 in 100.",
        explanation: "That's called the base rate.",
      }),
    ).toBeUndefined();
    for (const explanation of [
      "This is called by the grader after each run.",
      "This is called once per step.",
      "That is called when the run ends.",
      "This is called whenever a run finishes.",
      "This is called recursively by the scheduler.",
      "That is called during startup.",
      "This is called via the MCP tool.",
    ])
      expect(cardReplyProblem({ ...base, explanation })).toBeUndefined();
  });

  it("matches a keyPoint formula written with ² (phys)", () => {
    expect(keyPointFormula("So a = h/(5T²) here.", "Find a.", ["a = h/(5T^2)"])).toBe("h/(5T^2)");
  });
});

describe("lessonAnswerProgressStage", () => {
  it("checks the answer for 10 s, then writes the next question once a why is out", () => {
    expect(lessonAnswerProgressStage(9, "why-shown")).toBe("checking");
    expect(lessonAnswerProgressStage(10, "why-shown")).toBe("writing");
    expect(lessonAnswerProgressStage(60, "why-pending")).toBe("checking");
  });
  it("counts a quiz card's own explanation as the why", () => {
    expect(lessonAnswerRun('Quiz answer: "A", wrong.\n\n(card c1)', false)).toBe("why-shown");
    expect(lessonAnswerRun("Quiz answer: I don't know.\n\n(card c1)", false)).toBe("why-shown");
    expect(lessonAnswerRun('Number answer: "3 N", wrong.\n\n(card c1)', false)).toBe("why-shown");
    expect(lessonAnswerRun("Number answer: I don't know.\n\n(card c1)", false)).toBe("why-shown");
    expect(lessonAnswerRun("I don't know.\n\n(card c1)", false)).toBe("why-pending");
    expect(lessonAnswerRun("I don't know.\n\n(card c1)", true)).toBe("why-shown");
  });
});

describe("question card explanations", () => {
  it("readQuestionCard keeps a number or blanks card's explanation", () => {
    expect(
      readQuestionCard({
        question: "How much?",
        reply: "Work it out.",
        number: { answer: 2, tolerance: 0 },
        explanation: "Because two steps give 2.",
      }),
    ).toMatchObject({ explanation: "Because two steps give 2." });
    expect(
      readQuestionCard({
        question: "Fill ___",
        reply: "Recall it.",
        blanks: [{ answers: ["x"] }],
        explanation: "The symbol names the value.",
      }),
    ).toMatchObject({ explanation: "The symbol names the value." });
    expect(
      readQuestionCard({
        question: "How much?",
        reply: "Work it out.",
        number: { answer: 2, tolerance: 0 },
        explanation: " ",
      }),
    ).toBeUndefined();
    expect(
      readQuestionCard({
        question: "How much?",
        reply: "Work it out.",
        number: { answer: 2, tolerance: 0 },
        explanation: "x".repeat(601),
      }),
    ).toBeUndefined();
    expect(
      readQuestionCard({
        question: "How much?",
        reply: "Work it out.",
        number: { answer: 2, tolerance: 0 },
      }),
    ).toMatchObject({ number: { answer: 2 } });
  });

  it("parseCardAnswer reads an explained card's I don't know as an explained skip", () => {
    expect(parseCardAnswer("Number answer: I don't know.")).toEqual({
      kind: "skipped",
      label: "I don't know.",
      explained: true,
    });
    expect(parseCardAnswer("Blanks answer: I don't know.")).toEqual({
      kind: "skipped",
      label: "I don't know.",
      explained: true,
    });
    expect(
      questionCardUnknownMessage({
        question: "?",
        number: { answer: 1, tolerance: 0 },
        explanation: "Because.",
      }),
    ).toBe("Number answer: I don't know.");
  });

  it("withCardGradeNote tells the tutor an explained card's skip shows the answer", () => {
    expect(withCardGradeNote(cardAnswerMessage("Number answer: I don't know.", "c-1"))).toContain(
      "right answer and its explanation; don't repeat or rework them",
    );
    expect(withCardGradeNote(cardAnswerMessage("I don't know.", "c-1"))).toContain(
      "Work its answer out first",
    );
  });
});

const card: QuizCard = {
  reply: "The teaching this card tests.",
  answer: "High",
  explanation: "Because",
  level: "apply",
  question: "Which?",
  wrongOptions: [
    { option: "Low", wrongIdea: "Mistake" },
    { option: "Medium", wrongIdea: "Another" },
  ],
};

describe("quiz cards", () => {
  it("detects unrendered math only in static picture text", () => {
    const cases: ReadonlyArray<readonly [string, boolean]> = [
      ["<figcaption>$F_N$</figcaption>", true],
      [String.raw`<text>\(x^2\)</text>`, true],
      [String.raw`<p>\[x_{12}\]</p>`, true],
      ["<p>$x^{2}$</p>", true],
      [String.raw`<p>$\alpha$</p>`, true],
      [String.raw`<p>\frac{1}{2}</p>`, true],
      [String.raw`<text>\theta</text>`, true],
      [String.raw`<text>\sqrt{2}</text>`, true],
      ["<text>F_N</text>", true],
      ["<text>Q_S</text>", true],
      ["<text>Q_G = Q_S = Q_E</text>", true],
      ["<p>z_i, x_{12}, x_ab</p>", true],
      ["<p>locked_kept agent_view_sha256 QSPI_SS U202.56</p>", false],
      ["<p>x_abc ax_i x_i2a x_i_more</p>", false],
      ["<p>$5 and $10</p>", false],
      ["<p>$5, or $6 with tax</p>", false],
      ["<p>df$age df$income</p>", false],
      ["<text>PATH=$PATH:$HOME/bin, =B$1*$A2</text>", false],
      ["<p>$x$</p>", true],
      ["<p>1. Logits $z$</p>", true],
      ["<p>Prompt: solve $2x + 1 = 7$</p>", true],
      [String.raw`<p data-label="$F_N$ \theta Q_S">Normal force</p>`, false],
      [String.raw`<style>.Q_S { content: '\theta $F_N$'; }</style><p>Force</p>`, false],
      [String.raw`<script>const label = '\theta $F_N$ Q_S';</script>`, false],
      ['<script src="math.js"></script><p>$F_N$ Q_S</p>', false],
      ['<SCRIPT type="module"></SCRIPT><text>Q_S</text>', false],
      ["<!-- $F_N$ Q_S --><p>Force</p>", false],
      [
        String.raw`<pre>x_1 = a_b; printf("%d\n", n); /\d+/</pre><code>\usepackage{x}</code>`,
        false,
      ],
      [String.raw`<p>C:\Users\me\temp and \\server\share</p>`, false],
      ["<title>F_N</title><p>Force</p>", false],
      ["<p>See https://example.com/a_b/x_1.png?v_2</p>", false],
      [String.raw`<text>\hbar \psi</text>`, true],
      [
        '<p>F<sub>N</sub> x<sup>2</sup> θ</p><text>Q<tspan baseline-shift="sub">S</tspan></text>',
        false,
      ],
    ];
    for (const [html, expected] of cases) {
      expect(hasUnrenderedPictureMath(html), html).toBe(expected);
    }
  });

  it("drops reply paragraphs already shown above the card, never the whole reply", () => {
    const example = "Worked example: x(t) = t⁴ gives v(t) = 4t³, so a(2 s) = 48 m/s².";
    const reply = `${example}\n\nNow run it backwards.`;
    expect(withoutShownParagraphs(reply, `Differentiate twice.\n\n${example}`)).toBe(
      "Now run it backwards.",
    );
    expect(withoutShownParagraphs(example, example)).toBe(example);
    const sent = "So the cat ≈ 2.7 times the dog, which means the cat is much heavier.";
    expect(
      withoutShownParagraphs(
        `${sent}\n\nNow try this one.`,
        withTermMeanings({ reply: sent, terms: [], around: "", answers: [] }),
      ),
    ).toBe("Now try this one.");
  });

  it("drops verdict sentences already covered by the sent why", () => {
    const why =
      "You worked out the formula at both times, which is the reliable method: −5 m puts the cart on the −x side, and moving to −5.61 m is a decrease, so it's heading toward −x.";
    const verdict =
      "The cart was right. But the last claim in your summary was wrong: a position vector pointing −î doesn't force motion toward −x. The lift was at −6 m and rising.";
    expect(withoutShownVerdictSentences(verdict, why)).toBe(
      "But the last claim in your summary was wrong: a position vector pointing −î doesn't force motion toward −x. The lift was at −6 m and rising.",
    );
    expect(withoutShownVerdictSentences(why, why)).toBe("");
    // The correction's only new word is "not", which coverage tokens drop.
    expect(
      withoutShownVerdictSentences(
        "But the force is not shared over more mass.",
        "Doubling the mass halves the acceleration, because force is shared over more mass.",
      ),
    ).toBe("But the force is not shared over more mass.");
  });

  it("finds the card the lesson still shows open and spots a picture that states its answer", () => {
    const card = {
      role: "assistant",
      id: "card:reply",
      text: "",
      createdAt: "2026-01-01T00:00:02Z",
    };
    // A question typed in the lesson leaves the card open, as the app shows it.
    const asked = {
      role: "user",
      text: "wait, what is a ratio?",
      createdAt: "2026-01-01T00:00:03Z",
    };
    expect(openLessonCardItemId([card, asked])).toBe("card");
    const answer = cardAnswerMessage("20", "card");
    expect(
      openLessonCardItemId([
        card,
        { role: "user", text: answer, createdAt: "2026-01-01T00:00:04Z" },
      ]),
    ).toBeUndefined();
    const answers = lessonCardAnswers({
      question: "Ratio?",
      number: { answer: 20.09, tolerance: 0 },
    });
    // A number card with a unit: the bare number in the picture still counts.
    expect(statesAnswer("<text>about 20.09 times</text>", answers[0]!)).toBe(true);
    expect(statesAnswer("<text>about 120.09 times</text>", answers[0]!)).toBe(false);
    expect(statesAnswer("<script>ctx.arc(20.09, 4)</script><text>ramp</text>", answers[0]!)).toBe(
      false,
    );
    expect(statesAnswer("<text>0.01&nbsp;to 0.25</text>", "0.01 to 0.25")).toBe(true);
    expect(statesAnswer("<text>ticks 0 10 20</text>", "20")).toBe(false);
  });

  it("closes an unanswered card when a later card is posted after a user exchange", () => {
    expect(
      answeredCardAnswers([
        { role: "assistant", id: "old:reply", text: "old", createdAt: "2026-01-01T00:00:00Z" },
        { role: "user", text: "next", createdAt: "2026-01-01T00:01:00Z" },
        { role: "assistant", id: "new:reply", text: "new", createdAt: "2026-01-01T00:02:00Z" },
      ]).get("old"),
    ).toBe("Replied in the chat.");
  });

  it("keeps a card open when the message before the newer card answered another card", () => {
    const replies = answeredCardAnswers([
      { role: "assistant", id: "a:reply", text: "a", createdAt: "2026-01-01T00:00:00Z" },
      { role: "assistant", id: "b:reply", text: "b", createdAt: "2026-01-01T00:00:00Z" },
      { role: "user", text: cardAnswerMessage("4", "a"), createdAt: "2026-01-01T00:01:00Z" },
      { role: "assistant", id: "c:reply", text: "c", createdAt: "2026-01-01T00:02:00Z" },
      { role: "user", text: "and now?", createdAt: "2026-01-01T00:03:00Z" },
    ]);
    expect(replies.get("a")).toBe("4");
    expect(replies.has("b")).toBe(false);
    expect(replies.has("c")).toBe(false);
  });

  it("keeps a superseded card closed after the learner speaks again", () => {
    const replies = answeredCardAnswers([
      { role: "assistant", id: "old:reply", text: "old", createdAt: "2026-01-01T00:00:00Z" },
      { role: "user", text: "just tell me", createdAt: "2026-01-01T00:01:00Z" },
      { role: "assistant", id: "new:reply", text: "new", createdAt: "2026-01-01T00:02:00Z" },
      { role: "user", text: "wait, what?", createdAt: "2026-01-01T00:03:00Z" },
    ]);
    expect(replies.get("old")).toBe("Replied in the chat.");
    expect(parseCardAnswer(replies.get("old")!)).toEqual({
      kind: "skipped",
      label: "Replied in the chat.",
    });
    expect(replies.has("new")).toBe(false);
  });

  it("keeps cards posted together open", () => {
    const replies = answeredCardAnswers([
      { role: "assistant", id: "old:reply", text: "old", createdAt: "2026-01-01T00:00:00Z" },
      { role: "assistant", id: "new:reply", text: "new", createdAt: "2026-01-01T00:00:00Z" },
      { role: "user", text: "next", createdAt: "2026-01-01T00:01:00Z" },
    ]);
    expect(replies.has("old")).toBe(false);
    expect(replies.has("new")).toBe(false);
  });

  it("closes a card from an explicit skip signal", () => {
    const answers = answeredCardAnswers(
      [{ role: "assistant", id: "pset:reply", text: "pset", createdAt: "2026-01-01T00:00:00Z" }],
      ["pset"],
    );
    expect(answers.get("pset")).toBe("Skipped.");
    expect(parseCardAnswer(answers.get("pset")!)).toEqual({ kind: "skipped", label: "Skipped." });
  });

  it("orders out-of-order projection replies by creation time", () => {
    const replies = answeredCardAnswers([
      {
        role: "assistant",
        id: "new:reply",
        text: "new",
        createdAt: DateTime.makeUnsafe("2026-01-01T00:02:00Z"),
      },
      { role: "user", text: "next", createdAt: DateTime.makeUnsafe("2026-01-01T00:01:00Z") },
      {
        role: "assistant",
        id: "old:reply",
        text: "old",
        createdAt: DateTime.makeUnsafe("2026-01-01T00:00:00Z"),
      },
    ]);
    expect(replies.get("old")).toBe("Replied in the chat.");
    expect(replies.has("new")).toBe(false);
  });

  it("statesAnswer reads through Markdown emphasis and maths delimiters", () => {
    expect(statesAnswer("friction pulls it back *down* the slope", "Down the slope")).toBe(true);
    expect(statesAnswer("friction pulls it back down the slope", "**Down** the _slope_")).toBe(
      true,
    );
    expect(statesAnswer("the start speed v_0 = 5", "v_0")).toBe(true);
    expect(statesAnswer("so 2*15 = 30", "215")).toBe(false);
    expect(statesAnswer("so sample at T = 0.25 here", "$T = 0.25$")).toBe(true);
    expect(statesAnswer("so sample at $T = 0.25$ here", "T = 0.25")).toBe(true);
  });

  it("refuses a number card when the text above restates an earlier formula", () => {
    const shownText = String.raw`Correct, and your working is the full method: find $F_N = W\cos\theta$ first, then $f=\mu F_N$.

The full recipe for a block sliding down a ramp:
1. Split the weight into $W\sin\theta$ and $W\cos\theta$.
2. Perpendicular to the slope the forces balance, so $F_N = W\cos\theta$, and then $f=\mu F_N$.
3. Along the slope, $F_{net} = W\sin\theta - f$, and then $a = F_{net}/m$.`;
    const input = {
      reply:
        "A crate weighing 50 N slides down a 37° ramp with coefficient of friction 0.5. Use g = 10 m/s², sin 37° = 0.6 and cos 37° = 0.8.",
      shownBefore: shownText.length,
      shownText,
      number: { answer: 2, tolerance: 0 },
      answers: ["2"],
    };
    expect(cardReplyProblem(input)).toBeUndefined();
    expect(
      cardReplyProblem({
        ...input,
        earlierText: String.raw`Sliding friction is $f = \mu F_N$. With no motion into the ramp, $F_N = W\cos\theta$.`,
      }),
    ).toMatch(/formula restated right above/u);
    const earlierText = String.raw`Sliding friction is $f = \mu F_N$.`;
    expect(
      cardReplyProblem({
        ...input,
        shownText: "",
        earlierText,
        verdict: String.raw`Right: $f = \mu F_N$.`,
      }),
    ).toMatch(/formula restated right above/u);
    // The answered quiz card's own explanation is checked for copies, not as a restatement.
    expect(
      cardReplyProblem({
        ...input,
        shownText: "",
        earlierText,
        answeredFeedback: String.raw`$f = \mu F_N$`,
      }),
    ).toBeUndefined();
  });

  it("refuses a number card whose answer is within tolerance in the text above", () => {
    expect(
      cardReplyProblem({
        reply: "Use this new case.",
        shownBefore: 250,
        shownText: "Board B scores ≈ 0.24.",
        number: { answer: 0.2404, tolerance: 0.002 },
      }),
    ).toMatch(/answer is stated just above/u);
  });

  it("does not treat a percent as a plain-number answer", () => {
    const base = {
      reply: "Try a fresh case.",
      shownBefore: 250,
      shownText: "The earlier result was 0.988³⁰⁰ ≈ 2.6%.",
      number: { answer: 2.64, tolerance: 0.06 },
    };
    expect(cardReplyProblem(base) ?? "").not.toMatch(/answer is stated just above/u);
    expect(cardReplyProblem({ ...base, number: { ...base.number, unit: "%" } })).toMatch(
      /answer is stated just above/u,
    );
    expect(cardReplyProblem({ ...base, question: "What percent of rollouts are clean?" })).toMatch(
      /answer is stated just above/u,
    );
  });

  it("refuses card leads that give the case's solving steps", () => {
    const input = {
      shownBefore: 250,
      reply:
        "A ramp is tilted at 30°, and a block weighs 20 newtons and stays still. You'll need two steps: first work out which part of the weight you need, then think about which force that part tells you about.",
    };
    for (const reply of [
      input.reply,
      "You'll need everything so far: the weight's two parts, F_N, the friction limit, and the comparison.",
      "Work it the same way as before, and then take one more step at the end.",
      "To answer, you'll need both what a near-zero T does to softmax and how the advantage is computed.",
      "Only one of them is useful here. First decide which part of the weight friction has to cancel.",
      "The surfaces have μ = 0.5. You'll need the triangle first, then the friction limit.",
      "To answer it you need to decide which part of the weight friction has to balance.",
      "Only the gap matters. Work out how much more likely the higher token is, then split 1 in that ratio.",
    ])
      expect(cardReplyProblem({ ...input, reply })).toMatch(
        /tells the learner how to work this case/u,
      );
    for (const reply of [
      "A ramp is tilted at 30°, and a block weighs 20 newtons and stays still. The angle and weight are given, and the question asks for the normal force and whether the block moves. Use the stated values and describe the result.",
      // Walk r22 cw2: naming what to find is not a step.
      "The run crashed before its checks finished. You need to decide what entry, if any, this trial should get.",
    ])
      expect(cardReplyProblem({ ...input, reply })).toBeUndefined();
  });

  it("refuses a card whose Greek letter no visible text has shown", () => {
    const input = {
      reply: "x".repeat(250),
      question: "What does μ represent?",
      shownBefore: 250,
    };
    expect(cardReplyProblem(input)).toMatch(/uses μ/u);
    expect(
      cardReplyProblem({ ...input, earlierText: String.raw`The symbol $\mu$ means grip.` }),
    ).toBe(undefined);
    expect(
      cardReplyProblem({ ...input, terms: [{ term: "μ", meaning: "the grip" }] }),
    ).toBeUndefined();
    expect(cardReplyProblem({ ...input, question: "What does Ω represent?" })).toBeUndefined();
    expect(cardReplyProblem({ ...input, question: "Which 10 μF capacitor?" })).toBeUndefined();
    // Wrong options may name symbols the lesson never used.
    expect(
      cardReplyProblem({
        ...input,
        earlierText: "μ is the grip number.",
        answers: ["μ"],
        quiz: { question: "Which symbol is the grip number?", wrongOptions: ["θ", "ρ"] },
      }),
    ).toBeUndefined();
  });

  it("refuses a card whose explanation uses an operation no visible text has taught (walk r22 forces)", () => {
    const input = {
      reply: `Now run the triangle backwards. The weight is 10 N and its into-ramp part is 8 N. ${"x".repeat(200)}`,
      earlierText: String.raw`The two parts and the weight make a right triangle, so $c^2 = a^2 + b^2$, where $a^2$ means a times a.`,
      question: "What is the downhill part, in newtons?",
      number: { answer: 6, tolerance: 0.1 },
      explanation: String.raw`$10^2 - 8^2 = 36$, so the downhill part is $\sqrt{36} = 6$ N.`,
      shownBefore: 250,
    };
    expect(cardReplyProblem(input)).toMatch(/explanation uses a square root/u);
    expect(
      cardReplyProblem({
        ...input,
        earlierText: `${input.earlierText} To undo a square, take the square root: √36 = 6.`,
      }),
    ).toBeUndefined();
    expect(cardReplyProblem({ ...input, explanation: "10 − 8 = 2" })).toBeUndefined();
    expect(
      cardReplyProblem({ ...input, explanation: "The run log (details.json) lists it." }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        ...input,
        explanation: "Friction is an integral part of it: 10 − 8 = 2.",
      }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({ ...input, earlierText: `${input.earlierText} Take sqrt(36) = 6.` }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        ...input,
        earlierText: "Binary search takes O(log n) steps.",
        explanation: "$\\log_2(1024) = 10$ halvings.",
      }),
    ).toBeUndefined();
    expect(cardReplyProblem({ ...input, purpose: "opening-check" })).toBeUndefined();
    // The r22 box and a QA card undid a square without writing √.
    for (const explanation of [
      String.raw`Then $10^2 = a^2 + 8^2$, which means $100 = a^2 + 64$. So $a^2 = 36$, and $a = 6$ newtons, since $6 \times 6 = 36$.`,
      "Rise: 13² = rise² + 12², so rise² = 169 − 144 = 25 and rise = 5 m.",
    ])
      expect(cardReplyProblem({ ...input, explanation })).toMatch(/uses a square root/u);
    expect(
      cardReplyProblem({
        ...input,
        explanation: "The speed is v = 3 m/s, so v² = 9 and KE = 9 J.",
      }),
    ).toBeUndefined();
  });

  it("a Source line that states the answer refuses the card", () => {
    const input = { reply: "Try a new case.", shownBefore: 250, answers: ["Down the slope"] };
    expect(cardReplyProblem(input)).toBeUndefined();
    expect(
      cardReplyProblem({ ...input, source: "Diagram: friction points down the slope" }),
    ).toMatch(/answer is stated/u);
  });

  it("refuses a two-case pair quiz whose outcomes the text above states", () => {
    const input = {
      reply:
        "Same task, two runs: A saves a readable board with no tracks; B saves a file cut off mid-write.",
      shownBefore: 250,
      answers: ["A is 0.01 or more; B is exactly 0"],
      quiz: {
        question: "Which pair of rewards do runs A and B record?",
        wrongOptions: [
          "Both are exactly 0",
          "Both are 0.01 or more",
          "A is exactly 0; B is 0.01 or more",
        ],
      },
    };
    expect(cardReplyProblem(input)).toBeUndefined();
    expect(
      cardReplyProblem({
        ...input,
        shownText:
          "The gate asks whether KiCad can read the board file. If yes, even if every check fails, the dead band's formula still gives at least 0.01. If no, nothing is graded and the reward is exactly 0.",
      }),
    ).toMatch(/which case gets which outcome/u);
    expect(
      cardReplyProblem({ ...input, shownText: "There are 0 tracks and 0.01 mm gaps." }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        ...input,
        previousText: "The floor is 0.01.",
        shownText: "An unreadable board's reward equals 0.",
      }),
    ).toMatch(/which case gets which outcome/u);
  });

  it("requires teaching in the visible reply unless a purpose permits framing", () => {
    expect(MIN_CARD_REPLY_CHARS).toBe(250);
    expect(cardReplyProblem({ reply: "Short.", shownBefore: 0 })).toBeDefined();
    expect(cardReplyProblem({ reply: "Short.", shownBefore: 250 })).toBeUndefined();
    expect(cardReplyProblem({ reply: "x".repeat(250), shownBefore: 0 })).toBeUndefined();
    expect(
      cardReplyProblem({ reply: "Short.", purpose: "opening-check", shownBefore: 0 }),
    ).toBeUndefined();
  });
  it.each([
    [String.raw`$\vec F_{\text{net}} = m\vec a$`, true],
    [String.raw`$F_N = mg\cos\theta$`, true],
    [String.raw`$f = \mu F_N$`, true],
    [String.raw`$W\sin\theta + f = ma$`, true],
    [String.raw`$|\vec F| = \sqrt{F_x^2 + F_y^2}$`, true],
    [String.raw`$A_i = r_i - \bar r$`, true],
    [String.raw`$v_{avg} = \frac{\Delta x}{\Delta t}$`, true],
    ["$x(t) = b t^2$", true],
    ["$T = 0.7$", false],
    [String.raw`$\sin 37^\circ = 0.6$`, false],
    ["$x(t) = 4t - t^2$", false],
    [String.raw`$y(t) = t^3 - \frac{1}{4}t^4$`, false],
    ["$x(t) = t^2$", false],
    [String.raw`$\bar r = (1+1+0+0)/4 = 0.5$`, false],
    ["$Q = 0.9$", false],
    [String.raw`$R = 10\,\text{k}\Omega$`, false],
    ["$x > 0$", false],
    ["The normal force balances the part of weight pushing into the ramp.", false],
    ["F = ma", false],
    [String.raw`\(f = \mu F_N\)`, true],
    [String.raw`\[f = \mu F_N\]`, true],
    [String.raw`$$f = \mu F_N$$`, true],
  ])(
    "refuses a number reply that restates a general formula: %s (refused: %s)",
    (reply, refused) => {
      const problem = cardReplyProblem({
        reply,
        number: { answer: 2, tolerance: 0 },
        shownBefore: 250,
        shownText: reply,
      });
      if (refused) expect(problem).toMatch(/restates a formula/u);
      else expect(problem).toBeUndefined();
    },
  );
  it("lets a number reply teach a formula first, and refuses one restated from earlier in the lesson", () => {
    const reply = String.raw`Friction is $f = \mu F_N$. A crate with $F_N = 50$ N slides on a floor with $\mu = 0.3$.`;
    expect(
      cardReplyProblem({ reply, number: { answer: 2, tolerance: 0 }, shownBefore: 250 }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        reply,
        number: { answer: 2, tolerance: 0 },
        shownBefore: 250,
        earlierText: String.raw`Friction opposes sliding: $f = \mu F_N$.`,
      }),
    ).toMatch(/restates a formula/u);
    expect(
      cardReplyProblem({
        reply: String.raw`The part into the ramp is $W_\perp = W\cos\theta$. A 2 kg block sits on a 30° ramp.`,
        number: { answer: 2, tolerance: 0 },
        shownBefore: 250,
        shownText: String.raw`The part along the ramp is $W_\parallel = W\sin\theta$.`,
      }),
    ).toBeUndefined();
  });
  it("allows formulas outside a number reply or with an explain-back purpose", () => {
    const formula = String.raw`$f = \mu F_N$`;
    expect(
      cardReplyProblem({
        reply: formula,
        answers: ["Cannot tell"],
        quiz: { question: "Which block slides?", wrongOptions: ["Both", "Neither"] },
        shownBefore: 250,
        shownText: formula,
      }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        reply: formula,
        number: { answer: 2, tolerance: 0 },
        purpose: "explain-back",
        shownBefore: 0,
        shownText: formula,
      }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        reply: "A new ramp has a steeper angle.",
        number: { answer: 2, tolerance: 0 },
        verdict: formula,
        shownText: formula,
        shownBefore: 250,
      }),
    ).toBeUndefined();
  });
  it.each([
    ['Quiz answer: "High", right.', 'Quiz answer: "High".'],
    ['Quiz answer: "Low", wrong.', 'Quiz answer: "Low".'],
    [
      'Quiz answer: "High", right. Confidence: 70%. Options as shown: 1. "Low"; 2. "High". My thinking: it rises',
      'Quiz answer: "High". Confidence: 70%. My thinking: it rises',
    ],
    [
      'Quiz answer: I don\'t know. Options as shown: 1. "Low". My thinking: unsure',
      "Quiz answer: I don't know. My thinking: unsure",
    ],
    [
      'Number answer: "9.8 m/s²", right. My thinking: gravity',
      'Number answer: "9.8 m/s²". My thinking: gravity',
    ],
    [
      'Blanks answer: 1. "m", right; 2. "x", wrong. My thinking: units',
      'Blanks answer: 1. "m"; 2. "x". My thinking: units',
    ],
    [
      'Blanks answer: 1. "m", right. My thinking: 1. "x", wrong.',
      'Blanks answer: 1. "m". My thinking: 1. "x", wrong.',
    ],
    [
      "A normal message, right. My thinking: unchanged",
      "A normal message, right. My thinking: unchanged",
    ],
  ])("shows a card answer without its grade: %s", (text, expected) => {
    expect(cardAnswerDisplayText(cardAnswerMessage(text, "c-1"))).toBe(expected);
  });

  it("leaves a typed look-alike of a card answer as written", () => {
    expect(cardAnswerDisplayText('Number answer: "5", wrong. Why?')).toBe(
      'Number answer: "5", wrong. Why?',
    );
    expect(withCardGradeNote('Number answer: "5", wrong. Why?')).toBe(
      'Number answer: "5", wrong. Why?',
    );
  });

  it("notes a free-text card answer is closed before the tutor sees it", () => {
    const text = cardAnswerMessage("Can I get a hint?", "c-1");
    expect(withCardGradeNote(text)).toContain(
      "The card is now closed for the learner. If this message asks for help instead of answering, give the help, then ask the card again as a new card; never send them back to the closed card.",
    );
    expect(withCardGradeNote(text)).toMatch(/\(card c-1\)$/u);
  });

  it.each([
    [
      'Number answer: "6 V", wrong. My thinking: bigger share',
      "Number answer: \"6 V\", wrong. The card already shows the learner this grade, the right answer and its explanation; don't repeat them, now or later. If their thinking holds something the card doesn't answer (a slip, a wrong claim, a question), answer just that first: before any other tool call, send just that in a line or two with send_to_user. Until it is sent, think only about those lines, not about earlier turns, a picture, a card or the next step; plan those after it is sent. Otherwise send no why. When you post the next card, first teach its step in words the learner sees, sent with send_to_user before any picture or the card. Until those words are sent, think only about them, not about a picture's layout or the card; plan those after. Your thinking never reaches the learner, and a picture's labels don't teach on their own. My thinking: bigger share",
    ],
    [
      'Quiz answer: "Turn right.", right. Confidence: 80%.',
      "Quiz answer: \"Turn right.\", right. The card already shows the learner this grade, its explanation and the wrong idea behind their pick; don't repeat them, now or later. If their thinking holds something the card doesn't answer (a slip, a wrong claim, a question), answer just that first: before any other tool call, send just that in a line or two with send_to_user. Until it is sent, think only about those lines, not about earlier turns, a picture, a card or the next step; plan those after it is sent. Otherwise send no why. When you post the next card, first teach its step in words the learner sees, sent with send_to_user before any picture or the card. Until those words are sent, think only about them, not about a picture's layout or the card; plan those after. Your thinking never reaches the learner, and a picture's labels don't teach on their own. Confidence: 80%.",
    ],
    [
      'Blanks answer: 1. "Ohm", right; 2. "volt", wrong.',
      "Blanks answer: 1. \"Ohm\", right; 2. \"volt\", wrong. The card already shows the learner this grade, the right answer and its explanation; don't repeat them, now or later. If their thinking holds something the card doesn't answer (a slip, a wrong claim, a question), answer just that first: before any other tool call, send just that in a line or two with send_to_user. Until it is sent, think only about those lines, not about earlier turns, a picture, a card or the next step; plan those after it is sent. Otherwise send no why. When you post the next card, first teach its step in words the learner sees, sent with send_to_user before any picture or the card. Until those words are sent, think only about them, not about a picture's layout or the card; plan those after. Your thinking never reaches the learner, and a picture's labels don't teach on their own.",
    ],
    [
      'Quiz answer: I don\'t know. Options as shown: 1. "A".',
      "Quiz answer: I don't know. Options as shown: 1. \"A\".\n\nThe card already shows the learner the right answer, its explanation and the wrong idea behind each option; don't repeat or rework them or reuse its numbers (teach on with a new case), now or later. If their thinking holds something the card doesn't answer (a slip, a wrong claim, a question), answer just that first: before any other tool call, send just that in a line or two with send_to_user. Until it is sent, think only about those lines, not about earlier turns, a picture, a card or the next step; plan those after it is sent. Otherwise send no why. When you post the next card, first teach its step in words the learner sees, sent with send_to_user before any picture or the card. Until those words are sent, think only about them, not about a picture's layout or the card; plan those after. Your thinking never reaches the learner, and a picture's labels don't teach on their own.",
    ],
    [
      "Why is it right?",
      "Why is it right?\n\nThe card is now closed for the learner. If this message asks for help instead of answering, give the help, then ask the card again as a new card; never send them back to the closed card. Otherwise give your verdict (what holds and what is missing or wrong, judged against the answer you wrote before asking) in plain words, using no term you haven't taught: before any other tool call, send just that in a line or two with send_to_user. Until it is sent, think only about those lines, not about earlier turns, a picture, a card or the next step; plan those after it is sent.",
    ],
    [
      "I don't know.",
      "I don't know.\n\nThe card shows them nothing more. Work its answer out first: before any other tool call, send that working in a few short plain steps with send_to_user. Until it is sent, think only about those lines, not about earlier turns, a picture, a card or the next step; plan those after it is sent.",
    ],
  ])("notes a card-graded answer for the tutor: %s", (text, expected) => {
    expect(withCardGradeNote(cardAnswerMessage(text, "c-1"))).toBe(
      cardAnswerMessage(expected, "c-1"),
    );
  });

  it.each([
    ['Quiz answer: "A", wrong.', true],
    ['Number answer: "2 V", right.', true],
    ['Blanks answer: 1. "m", right; 2. "x", wrong.', true],
    ['Quiz answer: I don\'t know. Options as shown: 1. "A".', false],
    ["I don't know.", false],
    ["Skipped.", false],
    ["Why is it right?", false],
  ])("knows when the card shows the grade: %s", (text, graded) => {
    expect(cardAnswerGraded(text)).toBe(graded);
  });

  it("requires a visible verdict after an answered card", () => {
    expect(
      cardReplyProblem({
        reply: "Short.",
        purpose: "opening-check",
        shownBefore: 0,
        answeredCard: true,
        visibleSinceAnswer: false,
      }),
    ).toMatch(/no verdict/u);
    expect(
      cardReplyProblem({
        reply: "Short.",
        purpose: "opening-check",
        shownBefore: 0,
        answeredCard: true,
        visibleSinceAnswer: false,
        verdict: "That is right because the units match.",
      }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        reply: "Short.",
        shownBefore: 0,
        answeredCard: true,
        visibleSinceAnswer: true,
      }),
    ).toMatch(/already gave your verdict on their answer, don't repeat it/u);
    expect(
      cardReplyProblem({
        reply: "Short.",
        purpose: "opening-check",
        shownBefore: 0,
        answeredCard: true,
        cardGraded: true,
      }),
    ).toMatch(/already shows right or wrong.*explain why.*without repeating/iu);
    expect(
      cardReplyProblem({
        reply: "Short.",
        shownBefore: 0,
        answeredCard: true,
        cardGraded: true,
        visibleSinceAnswer: true,
      }),
    ).toMatch(/already gave your verdict on their answer, don't repeat it/u);
    expect(cardReplyProblem({ reply: "Short.", shownBefore: 0 })).toBeDefined();
    // A graded quiz shows its own explanation, so no why is forced (walk r19 math run 7).
    expect(
      cardReplyProblem({
        reply: "Short.",
        purpose: "opening-check",
        shownBefore: 0,
        answeredCard: true,
        cardGraded: true,
        answeredFeedback: "Identical rollouts get the same reward, so every advantage is about 0.",
      }),
    ).toBeUndefined();
  });
  it("refuses the first card after the opening check until teaching text is shown", () => {
    const setup = `A model has three tokens with logits 103, 101 and 100. ${"x".repeat(250)}`;
    const afterOpening = {
      reply: setup,
      answeredCard: true,
      afterOpeningCheck: true,
      verdict: "Right: the model scores every token and softmax turns the scores into chances.",
    };
    expect(cardReplyProblem({ ...afterOpening, shownBefore: 0 })).toMatch(
      /first card after their opening answer.*seen none.*send_to_user/su,
    );
    expect(cardReplyProblem({ ...afterOpening, shownBefore: 400 })).toBeUndefined();
    // With the verdict in its own field, one paragraph of sent teaching counts in full.
    const sent = "Softmax turns scores into probabilities. ".repeat(8);
    expect(cardReplyProblem({ ...afterOpening, shownBefore: 0, shownText: sent })).toBeUndefined();
    const { verdict: _, ...withoutVerdict } = afterOpening;
    expect(
      cardReplyProblem({
        ...withoutVerdict,
        visibleSinceAnswer: true,
        shownBefore: 0,
        shownText: `Right. ${sent}`,
      }),
    ).toMatch(/first card after their opening answer/u);
    expect(cardReplyProblem({ ...afterOpening, shownBefore: 0, afterOpeningCheck: false })).toBe(
      undefined,
    );
  });
  it("refuses a reply that points back when nothing was taught visibly this turn", () => {
    const pointsBack = `Use the weights and band formulas I just gave: Q is the weighted average. ${"x".repeat(250)}`;
    expect(cardReplyProblem({ reply: pointsBack, shownBefore: 0 })).toMatch(/points back/u);
    expect(cardReplyProblem({ reply: pointsBack, shownBefore: 300 })).toBeUndefined();
    expect(
      cardReplyProblem({
        reply: `Q is the weighted average defined above. ${"x".repeat(250)}`,
        shownBefore: 0,
      }),
    ).toMatch(/points back/u);
    expect(
      cardReplyProblem({
        reply: `Recall the force diagram we drew last time. ${"x".repeat(250)}`,
        shownBefore: 0,
      }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({ reply: `I recall nothing odd. ${"x".repeat(250)}`, shownBefore: 0 }),
    ).toBeUndefined();
  });
  it("refuses answers repeated in the visible teaching", () => {
    expect(
      cardReplyProblem({
        reply: "The clearance is 3.0 mm between different mains conductors.",
        answers: ["3.0 mm"],
        shownBefore: 0,
      }),
    ).toBe(
      "The answer is stated just above, so it can be copied. Ask about the taught idea on a changed case (other numbers or another situation) whose answer isn't written above. Use only steps the visible text has taught; don't hold one back to make the card new.",
    );
    expect(
      cardReplyProblem({
        reply: "The score uses bands.",
        shownText: "The score is 0.5 reward when half the checks pass.",
        answers: ["0.5 reward"],
        shownBefore: 0,
      }),
    ).toBe(
      "The answer is stated just above, so it can be copied. Ask about the taught idea on a changed case (other numbers or another situation) whose answer isn't written above. Use only steps the visible text has taught; don't hold one back to make the card new.",
    );
    expect(
      cardReplyProblem({ reply: "The answer is A.", answers: ["A"], shownBefore: 0 }),
    ).toBeDefined();
    expect(
      cardReplyProblem({
        reply: "Friction matches the push it opposes, so a 20 N push means 20 N of friction.",
        answers: ["20 N"],
        shownBefore: 0,
      }),
    ).toBe(
      "The answer is stated just above, so it can be copied. Ask about the taught idea on a changed case (other numbers or another situation) whose answer isn't written above. Use only steps the visible text has taught; don't hold one back to make the card new.",
    );
    expect(
      cardReplyProblem({
        reply: "Right. Friction opposes the push.",
        answers: ["Right"],
        shownBefore: 250,
      }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        reply: "Steps:\n1. Add the forces.\n2. Divide by mass in m/s^2.\n3. Check units.",
        answers: ["3 m/s^2"],
        shownBefore: 250,
      }),
    ).toBeUndefined();
    // r14 cw2: the correction in the card's own verdict held the next answer.
    expect(
      cardReplyProblem({
        verdict:
          "Not saved yet. A dead failure lands in 0.01 to 0.25, so your run scores about 0.248.",
        reply: "The two failing bands, with the facts written out.",
        answers: ["0.248"],
        shownBefore: 250,
      }),
    ).toMatch(/stated/u);
  });
  it("refuses a quiz whose lead points only at its right option (r14)", () => {
    const quiz = (question: string, answer: string, wrongOptions: ReadonlyArray<string>) => ({
      answers: [answer],
      quiz: { question, wrongOptions },
      shownBefore: 250,
    });
    const softmax = quiz(
      "Your RL setup must keep rollout sampling at $T=1.5$ for extra exploration. Which change to the training step that computes each sampled token's probability keeps it consistent with the sampling?",
      "Divide the logits by 1.5 before softmax",
      ["Leave the logits as they are", "Multiply the logits by 1.5 before softmax"],
    );
    expect(
      cardReplyProblem({
        ...softmax,
        reply:
          "Rule: the probabilities the trainer uses for a sampled token must come from the same distribution the token was sampled from. Softmax with temperature divides logits by $T$, so the trainer has to apply the same division.",
      }),
    ).toMatch(/points to its right option/u);
    expect(
      cardReplyProblem({
        ...softmax,
        reply:
          "Rule: the trainer's probabilities must come from the same distribution the token was sampled from. Temperature reshapes that distribution, so think about which way it moved.",
      }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        ...quiz("What does the gate select?", "Amber lantern", ["Silver compass", "Copper anchor"]),
        reply: "Apply the selection rule to this new case.",
        shownText: "The amber lantern marks the exit.",
      }),
    ).toMatch(/points to its right option/u);
    expect(
      cardReplyProblem({
        ...quiz(
          "A task builder is packaging a routing task. A check needs a regulator's datasheet, and there's the original fully routed board. Where do these two go?",
          "Datasheet in environment/input, original board in tests/reference",
          [
            "Datasheet in tests/reference, original board in environment/input",
            "Datasheet and original board both in environment/input",
            "Datasheet and original board both in tests/reference",
          ],
        ),
        reply:
          "The build packages this as a folder. `environment/input/` holds what the agent sees: the starter files and the datasheets. `tests/` holds the verifier and a `reference/` copy of the original working board.",
      }),
    ).toMatch(/points to its right option/u);
    const checks = quiz(
      "An agent shifts header J101 3 mm to the right of its starter position, then re-routes so every net is fully joined by copper. Which single check fails?",
      "locked_kept",
      ["routing", "interface", "shorts"],
    );
    expect(
      cardReplyProblem({
        ...checks,
        reply:
          "The starter board fixes three parts in place: the headers J101 and J102 and the USB-C connector J201. `locked_kept` compares the position of those kept parts, and the board outline, against the starter.",
      }),
    ).toMatch(/points to its right option/u);
    // r13 cw2: only the right option's own words ("pass mark") sit in one sentence above.
    expect(
      cardReplyProblem({
        ...quiz(
          "An agent hands in a board that loads, is fully routed with no DRC errors, and has every pin right except a swapped USB D+ and D−. Treat `interface` as a required check. What does the run get?",
          "Reward just under the pass mark, and the run fails",
          [
            "Reward 0, and the run fails",
            "A high reward, and the run passes",
            "Reward scaled down by the share of pins wrong",
          ],
        ),
        reply:
          "- **Required:** a miss breaks a hard requirement. The run fails and reward is held at pass mark minus 0.001.\n- **Weighted:** partial credit that builds the shaped score.",
      }),
    ).toMatch(/points to its right option/u);
    // A lone shared connector ("plus") is not a pointer.
    expect(
      cardReplyProblem({
        ...quiz(
          "A masked slot sits in block 3 of an answer. Which tokens can it attend to?",
          "Blocks 1 and 2, plus all of block 3",
          ["Blocks 1 and 2 only", "Only tokens left of the slot", "Every block, including block 4"],
        ),
        reply:
          "Attention is bidirectional inside a block and causal across blocks, so a masked slot sees visible tokens on both sides within its block, plus every earlier block, clean. Later blocks are hidden.",
      }),
    ).toBeUndefined();
    // Every option taught side by side is a fair choice, and numbers are left to the answer check.
    expect(
      cardReplyProblem({
        ...checks,
        reply:
          "- `interface`: every pad carries the pin table's net name\n- `routing`: each net is joined by copper\n- `shorts`: no two nets are joined\n- `locked_kept`: the headers stay where they were",
      }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        ...quiz("How many tokens commit this step?", "1", ["2", "3", "0"]),
        reply: "So commits per step equal max(1, count above 0.9).",
      }),
    ).toBeUndefined();
  });
  it("checks units, unicode minus, prior text, and only substantial quiz answers", () => {
    expect(
      cardReplyProblem({
        reply: "Here is the worked result.",
        shownText: "The ratio is 20.09 times.",
        answers: ["20.09"],
        shownBefore: 0,
      }),
    ).toMatch(/stated/u);
    expect(
      cardReplyProblem({
        reply: "The result is −3.5.",
        answers: ["-3.5"],
        shownBefore: 0,
      }),
    ).toMatch(/stated/u);
    // A named idea counts only in this turn's text; a number also in the message before.
    const rule = {
      reply: "Apply the rule in this new setting.",
      answers: ["use conservation of momentum"],
      shownBefore: 250,
    };
    expect(
      cardReplyProblem({ ...rule, shownText: "The rule is use conservation of momentum." }),
    ).toMatch(/stated/u);
    expect(
      cardReplyProblem({ ...rule, previousText: "The rule is use conservation of momentum." }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        reply: "Try a new case.",
        previousText: "The correct answer was 0.01 to 0.25.",
        answers: ["0.01 to 0.25"],
        shownBefore: 250,
      }),
    ).toMatch(/stated/u);
    expect(
      cardReplyProblem({ reply: "Slowing down", answers: ["Slowing down"], shownBefore: 250 }),
    ).toBeUndefined();
    // A blank's one-word answer counts, unlike a short quiz option.
    expect(
      cardReplyProblem({
        reply: "The rubbing force that opposes sliding is friction.",
        answers: ["friction"],
        blankAnswers: ["friction"],
        shownBefore: 250,
      }),
    ).toMatch(/stated/u);
  });

  it("uses written precision when deciding whether a number gives away the answer", () => {
    const reply =
      "Use $g = 9.8\\ \\text{m/s}^2$, $\\sin 20° \\approx 0.342$ and $\\cos 20° \\approx 0.940$.";
    const card = { reply, number: { answer: 10.05, tolerance: 0.3 }, shownBefore: 250 };
    expect(cardReplyProblem(card)).toMatch(/shows 9\.8, which this card's tolerance \(±0\.3\)/u);
    expect(
      cardReplyProblem({ ...card, number: { answer: 10.05, tolerance: 0.2 } }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        ...card,
        reply: "That is about 520 J.",
        number: { answer: 523, tolerance: 10 },
      }),
    ).toMatch(/Set tolerance below 3\b/u);
    expect(cardReplyProblem({ ...card, reply: "The result is about 10.1 N." })).toMatch(
      /answer is stated/u,
    );
    expect(cardReplyProblem({ ...card, reply: "The result is 10.05 N." })).toMatch(
      /answer is stated/u,
    );
  });

  it("requires a visible answer to a learner's free question before another card", () => {
    const card = {
      reply: "Here is a fresh problem for you to try with the ideas from this lesson.",
      freeTextCard: true,
      lastMessage: "Where am I in the course?",
      visibleSinceLastUser: false,
      shownBefore: 250,
    };
    expect(cardReplyProblem(card)).toMatch(/last message asks something/u);
    expect(cardReplyProblem({ ...card, visibleSinceLastUser: true })).toBeUndefined();
    expect(
      cardReplyProblem({ ...card, answeredCard: true, visibleSinceAnswer: true }),
    ).toBeUndefined();
    expect(cardReplyProblem({ ...card, purpose: "opening-check" })).toBeUndefined();
    expect(cardReplyProblem({ ...card, lastMessage: "Can you explain this?" })).toMatch(
      /last message asks something/u,
    );
    expect(cardReplyProblem({ ...card, lastMessage: "No question here" })).toBeUndefined();
    expect(
      cardReplyProblem({ ...card, verdict: "Right: it doubles, because F = ma." }),
    ).toBeUndefined();
    expect(cardReplyProblem({ ...card, lastMessage: "今どこですか？" })).toMatch(/asks something/u);
    expect(
      cardReplyProblem({ ...card, lastMessage: "Watched www.youtube.com/watch?v=abc" }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({ ...card, lastMessage: "See https://example.com/?next=1" }),
    ).toBeUndefined();
  });
  it.each([
    ["gets reward exactly 0.", "0", true],
    ["4/2 = 2", "2", true],
    [String.raw`$\frac{4}{2} = 2$`, "2", true],
    ["$T = 2$", "2", false],
    ["A cart of mass $m = 2$ kg is pushed by $F = 4$ N.", "2", false],
    ["$v(t) = 2t$", "2", false],
    ["a gap of 2", "2", false],
    ["4 = 20", "2", false],
    ["5/2 = 2.5", "2", false],
    ["5/2 = 2,5", "2", false],
    ["4/2 ≈ **2**", "2", true],
    [String.raw`$4/2 \approx 2$`, "2", true],
    ["equals _2_", "2", true],
    ["equal to 2", "2", true],
    ["3 − 5 = −2", "-2", true],
    ["1 – 3 = –2", "−2", true],
    ["exactly 12", "12", true],
  ])("checks short results in shown text: %s (answer %s)", (shownText, answer, refused) => {
    const input = { reply: "Try a new case.", answers: [answer], shownBefore: 250 };
    const problem = cardReplyProblem({ ...input, shownText });
    if (refused) expect(problem).toMatch(/stated just above/u);
    else expect(problem).toBeUndefined();
    expect(cardReplyProblem({ ...input, previousText: shownText })).toBeUndefined();
  });
  it("refuses a rule copied from the reply, but not one sharing only repeated words", () => {
    expect(
      cardReplyProblem({
        reply: "A required check failed, so 0.799 is a cap rather than the score it earned.",
        answers: ["A required check failed; the 0.799 is a cap, not its score"],
        shownBefore: 250,
      }),
    ).toMatch(/stated/u);
    expect(
      cardReplyProblem({
        reply: "The verifier checks wiring, and the verifier checks each part.",
        answers: ["Hold it until the verifier checks each pin's net"],
        shownBefore: 250,
      }),
    ).toBeUndefined();
  });
  it("checks hidden key points and never lets explain-back purpose bypass the retest", () => {
    const keyPoints = ["A dead fail caps the reward at about 0.499."];
    const card = { keyPoints, answers: keyPoints, freeTextCard: true, shownBefore: 250 };
    const shown = "Right. A dead fail caps the reward at about 0.499, so the board drops a band.";
    expect(
      cardReplyProblem({
        ...card,
        reply: "Explain it back.",
        purpose: "explain-back",
        shownText: shown,
      }),
    ).toMatch(/fresh screen/u);
    expect(cardReplyProblem({ ...card, reply: "Why does it drop?", shownText: shown })).toMatch(
      /stated just above/u,
    );
    expect(
      cardReplyProblem({
        ...card,
        reply: "Try a different case with a changed input.",
        checksExplainBack: true,
        purpose: "explain-back",
      }),
    ).toMatch(/question_card with number or blanks/u);
  });
  it("requires and accepts a worked number answer after I don't know", () => {
    const unknownNumber = { answer: 20.09, tolerance: 0 };
    for (const visibleSinceAnswer of [false, true]) {
      const problem = cardReplyProblem({
        reply: "The ratio is about 20.",
        shownBefore: 0,
        unknownNumber,
        visibleSinceAnswer,
      });
      expect(problem).toMatch(/own answer/u);
      if (visibleSinceAnswer) expect(problem).not.toContain("or verdict");
    }
    // Once text is visible the card's verdict is dropped, so it can't carry the worked answer.
    expect(
      cardReplyProblem({
        reply: "Try another.",
        shownBefore: 0,
        unknownNumber,
        visibleSinceAnswer: true,
        verdict: "60.27 / 3 = 20.09",
      }),
    ).toMatch(/own answer/u);
    expect(
      cardReplyProblem({
        reply: "20.09 times: divide 60.27 by 3.",
        shownBefore: 250,
        unknownNumber,
      }),
    ).toBeUndefined();
    expect(
      cardReplyProblem({
        reply: "So $E = 1{,}500$ J.",
        shownBefore: 250,
        unknownNumber: { answer: 1500, tolerance: 0 },
      }),
    ).toBeUndefined();
  });
  it("blocks an explain-back retest until an ordinary card or a save intervenes", () => {
    const eb = (id: string) => ({ id, kind: "explain-back" as const });
    const answered = new Set(["eb1", "eb2", "practice"]);
    expect(explainBackRetestProblem([eb("eb1"), eb("eb2")], answered, "eb2")).toMatch(/new case/u);
    const practice = { id: "practice", kind: "card" as const };
    expect(
      explainBackRetestProblem([eb("eb1"), practice, eb("eb2")], answered, "eb2"),
    ).toBeUndefined();
    const save = { id: "save", kind: "save" as const };
    expect(explainBackRetestProblem([eb("eb1"), save, eb("eb2")], answered, "eb2")).toBeUndefined();
    // An unanswered card in between doesn't count.
    const open = { id: "open", kind: "card" as const };
    expect(explainBackRetestProblem([eb("eb1"), open, eb("eb2")], answered, "eb2")).toMatch(
      /new case/u,
    );
  });

  it("refuses saving an explain-back that copies the tutor text above (walk r22 forces)", () => {
    const correction = String.raw`**$\mu_s F_N$ is a ceiling, not the actual friction.** A still block's friction is exactly as big as it needs to be to cancel the downhill part, and no bigger. It only reaches $\mu_s F_N$ when the block is right on the edge of slipping.`;
    expect(
      explainBackCopyProblem(
        "split the weight. mu_s FN is a ceiling, not the actual friction. a still blocks friction is exactly as big as it needs to be to cancel the downhill part, and no bigger. it only reaches mu_s FN when the block is right on the edge of slipping.",
        correction,
      ),
    ).toMatch(
      /word for word \("is a ceiling not the actual friction a still blocks friction is exactly as big as it needs to be to cancel the downhill part and no bigger it only reaches mu s"\)/u,
    );
    expect(
      explainBackCopyProblem(
        "mu_s FN is only the most friction can be. when the block stays still, friction matches the downhill part exactly, and it hits that maximum only right before the block slips.",
        correction,
      ),
    ).toBeUndefined();
    const ownWords =
      "friction always equals mu times the normal force because the block presses on the ramp";
    expect(
      explainBackCopyProblem(
        `${ownWords}, but only when it is about to slip.`,
        `You wrote: "${ownWords}", but that's only the maximum.`,
      ),
    ).toBeUndefined();
  });

  it.each([
    [
      "number",
      cardAnswerMessage(
        numberAnswerMessage({
          answer: "0.85",
          card: { question: "Q", number: { answer: 0.925, tolerance: 0.002, unit: "reward" } },
        }),
        "number-1",
      ),
      { kind: "number", answer: "0.85 reward", grade: "wrong" },
    ],
    [
      "quiz",
      cardAnswerMessage(
        quizAnswerMessage({
          answer: 'the "best" one',
          correct: true,
          shownOptions: ["Low", 'the "best" one', "Medium"],
        }),
        "quiz-1",
      ),
      { kind: "quiz", answer: 'the "best" one', grade: "right" },
    ],
    [
      "blanks",
      cardAnswerMessage(
        blanksAnswerMessage({
          answers: ["x", 'say "hi"'],
          card: { question: "___ + ___", blanks: [{ answers: ["x"] }, { answers: ['say "hi"'] }] },
        }),
        "blanks-1",
      ),
      {
        kind: "blanks",
        answers: [
          { answer: "x", grade: "right" },
          { answer: 'say "hi"', grade: "right" },
        ],
      },
    ],
    [
      "skipped",
      cardAnswerMessage("I don't know.", "skipped-1"),
      { kind: "skipped", label: "I don't know." },
    ],
  ] as const)("parses %s learner answers and keeps stable card text", (_kind, text, expected) => {
    const [cardId] = text.match(/\(card (\S+)\)$/u)?.slice(1) ?? [];
    expect(parseCardAnswer(text.slice(0, text.lastIndexOf("\n\n(card ")))).toEqual(expected);
    expect(answeredCardAnswers([{ role: "user", text }]).get(cardId!)).toBe(
      text.slice(0, text.lastIndexOf("\n\n(card ")),
    );
  });

  it("a blank card's TeX before a blank stays math", () => {
    const question = String.raw`Using $\hat{i}$ (east) and $\hat{j}$ (north), the ball's change in velocity is $\Delta\vec{v}=\vec{v}_{\text{final}}-\vec{v}_{\text{initial}} = $ ___ $\hat{i}$ + ___ $\hat{j}$ (in m/s). Give the signed number for each blank.`;
    const card = readQuestionCard({
      question,
      blanks: [{ answers: ["-3"] }, { answers: ["4"] }],
    });
    expect(card).toBeDefined();
    const parts = card!.question.split(/_{3,}/u);
    expect(parts).toHaveLength(3);
    const tree = parseMarkdownWithMath(parts[0]!);
    const paragraph = tree.children[0];
    expect(paragraph?.type).toBe("paragraph");
    if (paragraph?.type !== "paragraph") throw new Error("Expected question paragraph");
    expect(paragraph.children).toContainEqual(
      expect.objectContaining({
        type: "inlineMath",
        value: String.raw`\Delta\vec{v}=\vec{v}_{\text{final}}-\vec{v}_{\text{initial}} =`,
      }),
    );
    expect(paragraph.children.some((node) => node.type === "emphasis")).toBe(false);
    expect(
      readQuestionCard({ question: "$5 and $10: ___", blanks: [{ answers: ["15"] }] })?.question,
    ).toBe("$5 and $10: ___");
    for (const question of [
      "It costs $5, so v_{0} = ___ for $x$",
      String.raw`Pay \$5 = ___ then $x$`,
    ])
      expect(readQuestionCard({ question, blanks: [{ answers: ["1"] }] })?.question).toBe(question);
  });

  it("reads bounded question cards", () => {
    expect(readQuestionCard({ question: "  Explain this. " })).toEqual({
      question: "Explain this.",
    });
    expect(readQuestionCard({ question: " " })).toBeUndefined();
    expect(readQuestionCard({ question: "x".repeat(2001) })).toBeUndefined();
    expect(
      readQuestionCard({
        question: "___ + ___",
        blanks: [{ answers: ["x"] }, { answers: ["y", " z "] }],
      }),
    ).toEqual({
      question: "___ + ___",
      blanks: [{ answers: ["x"] }, { answers: ["y", "z"] }],
    });
    expect(
      readQuestionCard({ question: "___", blanks: [{ answers: ["x"] }, { answers: ["y"] }] }),
    ).toBeUndefined();
    expect(
      readQuestionCard({
        question: "Q",
        blanks: [{ answers: ["x"] }],
        number: { answer: 1, tolerance: 0 },
      }),
    ).toBeUndefined();
    expect(
      readQuestionCard({ question: "Q", number: { answer: 1, tolerance: -1 } }),
    ).toBeUndefined();
    expect(
      readQuestionCard({ question: "Q", number: { answer: Number.NaN, tolerance: 0 } }),
    ).toBeUndefined();
    expect(
      readQuestionCard({ question: "Q", number: { answer: 1, tolerance: 0, unit: " m " } }),
    ).toEqual({
      question: "Q",
      number: { answer: 1, tolerance: 0, unit: "m" },
    });
    expect(
      readQuestionCard({ question: "Q", number: { answer: 1, tolerance: 0, unit: "" } }),
    ).toEqual({ question: "Q", number: { answer: 1, tolerance: 0 } });
    expect(
      readQuestionCard({
        question: "漢".repeat(1990) + " ___",
        blanks: [{ answers: ["漢", "字", "語", "文"].map((char) => char.repeat(100)) }],
      }),
    ).toBeUndefined();
    expect(
      readQuestionCard({
        question: "Why does the loop stop?",
        keyPoints: ["It stops when the condition becomes false."],
      }),
    ).toMatchObject({ keyPoints: ["It stops when the condition becomes false."] });
    expect(readQuestionCard({ question: "Q", keyPoints: ["x".repeat(201)] })).toBeUndefined();
  });
  it.each([
    ["grader/bank/compose.py; docs/grading.md is out of date", "The teaching."],
    ["", "The teaching."],
  ])("folds the source into the shown reply", (source, reply) => {
    expect(foldCardReply(reply, source)).toBe(
      source === "" ? reply : `${reply}\n\nSource: ${source}`,
    );
  });
  it("puts a verdict before teaching and source", () => {
    expect(foldCardReply("The teaching.", "grader.py", "That is right.")).toBe(
      "That is right.\n\nThe teaching.\n\nSource: grader.py",
    );
  });
  it.each([
    [
      "Right. Friction's direction is opposite the motion.",
      "Friction's direction is opposite the motion.",
    ],
    ["Wrong, but the force points uphill.", "The force points uphill."],
    ["**Exactly right.** The total is zero.", "The total is zero."],
    ["Your reasoning is correct; the units cancel.", "The units cancel."],
    ["Right angles need a different rule.", "Right angles need a different rule."],
    ["Correct units matter here.", "Correct units matter here."],
    ["Right-hand rule: curl your fingers.", "Right-hand rule: curl your fingers."],
    ["Right and left hands give opposite torques.", "Right and left hands give opposite torques."],
    ["Right.", "Right."],
    ["Exactly. The snow's $F_N$ cancels 470 N.", "The snow's $F_N$ cancels 470 N."],
    [
      "Exactly right, and that's the trap most people fall into. Friction comes from $F_N$.",
      "Friction comes from $F_N$.",
    ],
    ["That's exactly right, including the trap. The block moves up.", "The block moves up."],
    ["Every step in that chain was right. You split the weight.", "You split the weight."],
    ["That's the right reasoning. The ratio is 1.58.", "The ratio is 1.58."],
    ["Your reasoning holds at every step. Now add friction.", "Now add friction."],
    ["That's the trap most people fall into.", "That's the trap most people fall into."],
    [
      "Every step after this uses the right formula.",
      "Every step after this uses the right formula.",
    ],
    [
      "You're right that your hand pushes the book.",
      "You're right that your hand pushes the book.",
    ],
    [
      "Right, and the reason is that the net force is zero. Next, add friction.",
      "The reason is that the net force is zero. Next, add friction.",
    ],
    [
      "Your answer is right, but the method isn't correct. You divided instead.",
      "The method isn't correct. You divided instead.",
    ],
    [
      "That's the trap, and here's why: it's from the vertical.",
      "That's the trap, and here's why: it's from the vertical.",
    ],
    ["That's exactly the chain. Now add a ramp.", "Now add a ramp."],
  ])("strips only a leading grade clause", (input, expected) => {
    expect(stripLeadingCardGrade(input)).toBe(expected);
  });
  it("adds a listed term's meaning where the card first uses it undefined", () => {
    const kv = { term: "KV cache", meaning: "saved results for tokens already processed" };
    const fold = (reply: string, around = "", answers: Array<string> = []) =>
      withTermMeanings({ reply, terms: [kv], around, answers });
    expect(fold("The engine reuses the **KV cache** of finished blocks.")).toBe(
      "The engine reuses the **KV cache** (saved results for tokens already processed) of finished blocks.",
    );
    for (const defined of [
      "A KV cache is the saved results of earlier tokens.",
      "The KV cache (saved results) makes each step cheaper.",
      "Saved results, called the KV cache, make each step cheaper.",
      "It keeps a KV cache, results already saved for processed tokens, so steps are cheaper.",
    ]) {
      expect(fold(defined)).toBe(defined);
    }
    expect(fold("Each step is cheaper.", "The KV cache (saved results) is reused.")).toBe(
      "Each step is cheaper.",
    );
    expect(fold("Each step is cheaper.", "The engine keeps a KV cache.")).toBe(
      "Each step is cheaper.\n\nKV cache: saved results for tokens already processed.",
    );
    expect(fold("It is faster (the engine keeps a KV cache).")).toBe(
      "It is faster (the engine keeps a KV cache).\n\nKV cache: saved results for tokens already processed.",
    );
    expect(fold("What does the engine reuse?", "", ["KV cache"])).toBe(
      "What does the engine reuse?",
    );
    expect(
      fold("It reuses the KV cache.", "", ["It stores saved results for tokens already processed"]),
    ).toBe("It reuses the KV cache.");
    expect(fold("Run `KV cache` now.")).toBe(
      "Run `KV cache` now.\n\nKV cache: saved results for tokens already processed.",
    );
    expect(
      withTermMeanings({
        reply: "Perplexity uses the log probability of each token.",
        terms: [{ term: "log probability", meaning: "the log of a probability" }],
        around: "",
        answers: [],
      }),
    ).toBe("Perplexity uses the log probability (the log of a probability) of each token.");
    expect(
      withTermMeanings({
        reply: "It reads netlist.net and checks that each net has copper.",
        terms: [{ term: "net", meaning: "a group of pins wired together." }],
        around: "",
        answers: [],
      }),
    ).toBe(
      "It reads netlist.net and checks that each net (a group of pins wired together) has copper.",
    );
  });
  it("keeps possessives intact and glosses arrows once", () => {
    const reply = withTermMeanings({
      reply: "A lift's controller records data.",
      terms: [
        { term: "lift", meaning: "an elevator" },
        { term: "controller", meaning: "the electronics that run the lift and can record data" },
      ],
      around: "",
      answers: [],
    });
    expect(reply).toBe(
      "A lift's controller (the electronics that run the lift and can record data) records data.\n\nlift: an elevator.",
    );
    expect(
      withTermMeanings({
        reply: "Both lifts’ motors stop.",
        terms: [{ term: "lift", meaning: "an elevator" }],
        around: "",
        answers: [],
      }),
    ).toBe("Both lifts’ motors stop.\n\nlift: an elevator.");
    const arrow = withTermMeanings({
      reply: "Each point of score → about 2.7× the chance.",
      terms: [],
      around: "",
      answers: [],
    });
    expect(arrow).toContain("→: leads to, or turns into.");
  });
  it("recognizes a meaning taught after an earlier use, but still glosses an undefined term", () => {
    const meaning = "for a right triangle, the side opposite the angle divided by the longest side";
    const reply = "Which part is sin and which is cos?";
    const earlier =
      "I vaguely remember splitting gravity into two parts with sin and cos but not which is which.\n" +
      "A term can be used before its explanation, so keep following the lesson's thread.\n" +
      "- $\\sin\\theta$ is (side opposite $\\theta$) ÷ (longest side).";
    expect(
      withTermMeanings({
        reply,
        terms: [{ term: "sin", meaning }],
        around: "",
        answers: [],
        earlier,
      }),
    ).toBe(reply);
    expect(
      withTermMeanings({
        reply: "Which part is sin?",
        terms: [{ term: "sin", meaning }],
        around: "",
        answers: [],
        earlier: "I remember using sin in triangles, but no definition was given.",
      }),
    ).toContain(`sin (${meaning})`);
  });
  // Walk r15 cases: glossing inside TeX, repeating the tutor's own introduction, dropping a gloss.
  it("never edits TeX, repeats a definition above, or loses the tutor's own gloss", () => {
    const fold = (reply: string, term: string, meaning: string, around = "", earlier?: string) =>
      withTermMeanings({
        reply,
        terms: [{ term, meaning }],
        around,
        answers: [],
        ...(earlier === undefined ? {} : { earlier }),
      });
    const share = "the weighted share of checks met";
    expect(fold("Assume every check fails, so $Q = 0$.", "Q", share)).toBe(
      `Assume every check fails, so $Q = 0$.\n\nQ: ${share}.`,
    );
    expect(fold("Run B scores $Q = 0$.", "Q", share, "", `Let $Q$ be ${share}, from 0 to 1.`)).toBe(
      "Run B scores $Q = 0$.",
    );
    for (const [term, above] of [
      ["softmax", "*Softmax* turns them into probabilities."],
      ["logits", "One number per token, called a *logit*."],
      ["coefficient of friction", 'Here $\\mu$ ("mu") is the **coefficient of friction**.'],
      ["Newton's second law", "The rule, **Newton's second law**, is $F = ma$."],
      ["Theta (θ)", 'An angle $\\theta$ ("theta", the ramp\'s tilt angle).'],
    ] as const) {
      expect(fold(`Use ${term.split(" (")[0]} here.`, term, "a meaning", above)).toBe(
        `Use ${term.split(" (")[0]} here.`,
      );
    }
    expect(
      fold(
        "A high pin must reach $V_{IH}$, the chip's lowest input voltage that counts as high.",
        "V_IH",
        "the lowest input voltage the chip reads as high",
      ),
    ).toBe("A high pin must reach $V_{IH}$, the chip's lowest input voltage that counts as high.");
    expect(fold("A model has two tokens, A and B.", "token", "a piece of a word")).toBe(
      "A model has two tokens (a piece of a word), A and B.",
    );
    expect(fold("Use a 10 μF capacitor; μ is 0.3 here.", "μ", "the grip number")).toBe(
      "Use a 10 μF capacitor; μ (the grip number) is 0.3 here.",
    );
    expect(fold("It is faster.", "μ", "the letter for friction's grip", "Here $\\mu = 0.4$.")).toBe(
      "It is faster.\n\nμ: the letter for friction's grip.",
    );
    expect(
      withTermMeanings({
        reply: "It is faster.",
        terms: [
          { term: "rollout", meaning: "one run of a model" },
          { term: "log-probability", meaning: "the log of a probability" },
        ],
        around: "A rollout gives a log-probability.",
        answers: [],
      }),
    ).toBe(
      "It is faster.\n\nrollout: one run of a model.\n\nlog-probability: the log of a probability.",
    );
  });
  it("a label in brackets or after a colon is not a definition", () => {
    for (const [reply, term, meaning] of [
      ["shorts (dead)", "shorts", "unwanted copper connections between separate nets"],
      ["shorts: 1, passed", "shorts", "unwanted copper connections between separate nets"],
      [
        '"decoupling distance" (degraded class)',
        "decoupling distance",
        "the gap between a power pin and its nearby capacitor",
      ],
    ] as const) {
      expect(
        withTermMeanings({ reply, terms: [{ term, meaning }], around: "", answers: [] }),
      ).toContain(meaning);
    }
    const expReply = String.raw`$\exp(x)$: $e \approx 2.718$ raised to the power $x$`;
    expect(
      withTermMeanings({
        reply: expReply,
        terms: [{ term: "exp", meaning: "e, about 2.718, raised to the power x" }],
        around: "",
        answers: [],
      }),
    ).toBe(`${expReply}\n\n≈: about equal to.`);
    for (const reply of ["logits (raw scores)", "logits: raw scores"]) {
      expect(
        withTermMeanings({
          reply,
          terms: [{ term: "logits", meaning: "the raw scores a model gives each token" }],
          around: "",
          answers: [],
        }),
      ).toBe(reply);
    }
  });
  it("built-in meanings skip look-alikes and never stack", () => {
    const gloss = (reply: string, terms: ReadonlyArray<CardTerm> = [], earlier = "") =>
      withTermMeanings({ reply, terms, around: "", answers: [], earlier });
    for (const reply of [
      "The chip runs at 85°C.",
      "See <https://example.com> or <bob@example.com>.",
      "A Map<K, V> holds pairs.",
      "In Exp. 2 we doubled the rate.",
      "Come at this from the right angle.",
      "Check the power distribution network; the probability of a short is low.",
      "Short to ground. Check the power distribution network; the probability of a short is low.",
    ])
      expect(gloss(reply)).toBe(reply);
    expect(gloss("Compute exp(2).")).toBe(
      "Compute exp(2).\n\nexp: a calculator button: e (about 2.718) raised to the power of the number in brackets; each +1 in that number multiplies the result by about 2.72.",
    );
    expect(gloss("Here a > b holds.", [], "> Note: read this first.\ninput -> output")).toContain(
      "(greater than)",
    );
    expect(gloss("    - check that p < q holds")).toContain("(less than)");
    expect(
      gloss("`shorts` — 1, passed", [{ term: "shorts", meaning: "unwanted copper links" }]),
    ).toContain("unwanted copper links");
    expect(
      gloss("Draw a right angle at the corner.", [
        { term: "angle", meaning: "the opening between two lines" },
      ]).match(/\(/gu)?.length,
    ).toBe(1);
    expect(
      gloss("Read the logits.", [
        { term: "logit", meaning: "a raw score" },
        { term: "logits", meaning: "raw scores" },
      ]).match(/\(/gu)?.length,
    ).toBe(1);
  });

  it("glosses × and ÷ written in TeX", () => {
    const result = withTermMeanings({
      reply: String.raw`Compute $20 \times 3$ and $12 \div 4$.`,
      terms: [],
      around: "",
      answers: [],
    });
    expect(result).toContain("×: multiplied by.");
    expect(result).toContain("÷: divided by.");
  });

  it("spaces an inline gloss before a following number", () => {
    expect(
      withTermMeanings({ reply: "The chance is ×2.72.", terms: [], around: "", answers: [] }),
    ).toContain("× (multiplied by) 2.72");
  });

  it("puts nested meanings on their own gloss line", () => {
    const result = withTermMeanings({
      reply: "Training uses the update for that token.",
      terms: [],
      around: "",
      answers: [],
    });
    expect(result).toContain(
      "\n\nthe update: the training step that adjusts the model's internal numbers (its weights).",
    );
    expect(result).not.toContain("((");
  });

  it("puts a gloss line after the paragraph that first uses the symbol", () => {
    expect(
      withTermMeanings({
        reply: "First paragraph uses $T \\approx 1$.\n\nSecond paragraph continues.",
        terms: [],
        around: "",
        answers: [],
      }),
    ).toBe(
      "First paragraph uses $T \\approx 1$.\n\n≈: about equal to.\n\nSecond paragraph continues.",
    );
    // Never inside a display block that spans a blank line.
    expect(
      withTermMeanings({
        reply: "$$\nT \\approx 1\n\n$$\n\nThe sum.",
        terms: [],
        around: "",
        answers: [],
      }),
    ).toBe("$$\nT \\approx 1\n\n$$\n\nThe sum.\n\n≈: about equal to.");
  });

  // The old tag pattern took 212 s on 10,000 spaces; a linear one takes about 5 ms.
  it("reads < and > inside TeX as comparisons without spaces", () => {
    expect(
      withTermMeanings({
        reply: String.raw`At $T<1$ the leader gains.`,
        terms: [],
        around: "",
        answers: [],
      }),
    ).toBe(String.raw`At $T<1$ the leader gains.` + "\n\n<: less than.");
  });

  it("explains distribution with its sense in the sentence before", () => {
    expect(
      withTermMeanings({
        reply:
          "The model turns logits into probabilities. That shape is the distribution you control.",
        terms: [],
        around: "",
        answers: [],
      }),
    ).toContain("(the full list of chances");
  });

  it("strips tags from a long lesson in linear time", () => {
    expect(
      withTermMeanings({
        reply: "a < b",
        terms: [],
        around: "",
        answers: [],
        earlier: `<a${" ".repeat(10_000)}`,
      }),
    ).toContain("(less than)");
  });

  it("the app's own gloss doesn't count as the card defining the next term", () => {
    const ideal = {
      term: "ideal",
      meaning: "the target before the fail limit, the cutoff for failure",
    };
    const fail = { term: "fail limit", meaning: "the cutoff for failure" };
    const reply = "Compare ideal and fail limit.";
    expect(withTermMeanings({ reply, terms: [ideal, fail], around: "", answers: [] })).toBe(
      `Compare ideal (${ideal.meaning}) and fail limit (${fail.meaning}).`,
    );
    expect(
      withTermMeanings({
        reply,
        terms: [
          { ...ideal, meaning: "the fail limit (a boundary that makes a check fail)" },
          { ...fail, meaning: "a boundary that makes a check fail" },
        ],
        around: "",
        answers: [],
      }),
    ).toContain("and fail limit (a boundary that makes a check fail)");
  });
  it("explains <, >, °, logarithm, right angle and exp once per lesson", () => {
    const fold = (
      reply: string,
      earlier = "",
      terms: Array<{ term: string; meaning: string }> = [],
    ) => withTermMeanings({ reply, terms, around: "", answers: [], earlier });
    const meanings = [
      ["<", "$T < 1$", "less than"],
      [">", "x > 0", "greater than"],
      ["°", "Turn 30°.", "degrees, the unit for angles; a full turn is 360°"],
      [
        "logarithm",
        "Use a logarithm.",
        "the power you raise a base to, to get a number: log₁₀ 1000 = 3 because 10³ = 1000",
      ],
      [
        "right angle",
        "The walls meet at a right angle, like a corner.",
        "a square corner, exactly 90°",
      ],
      [
        "exp",
        String.raw`$\exp(z)$ is $e$ (about 2.718) raised to the power $z$`,
        "a calculator button: e (about 2.718) raised to the power of the number in brackets; each +1 in that number multiplies the result by about 2.72",
      ],
    ] as const;
    for (const [term, reply, meaning] of meanings) {
      const first = fold(reply);
      expect(first, term).toContain(meaning);
      expect(fold(reply, first), term).toBe(reply);
      const listed = { term, meaning: `the tutor's meaning for ${term}` };
      expect(fold(reply, "", [listed]), term).not.toContain(meaning);
    }
    for (const reply of [String.raw`Turn $30^\circ$.`, String.raw`Turn $30^{\circ}$.`]) {
      const first = fold(reply);
      expect(first).toBe(`${reply}\n\n°: ${meanings[2][2]}.`);
      expect(fold("Turn 45°.", first)).toBe("Turn 45°.");
    }
    expect(fold("Use exp(z).")).toContain(meanings[5][2]);
    expect(fold("x < 1", fold("x < 1"))).toBe("x < 1");
    expect(fold("Compare x > 0. The > symbol means greater than.")).toBe(
      "Compare x > 0. The > symbol means greater than.",
    );
    expect(fold('Use <i title="x > 0">values</i>; x > 0.')).toBe(
      'Use <i title="x > 0">values</i>; x > (greater than) 0.',
    );
    for (const reply of [
      "> quote",
      "x -> y",
      "x => y",
      "x <- y",
      "x<-y",
      "Use <b>bold</b>.",
      "`x < 1; x > 0; exp(z)`",
      "```js\nx < 1; x > 0; exp(z)\n```",
      "~~~js\nx < 1; x > 0; exp(z)\n~~~",
      "<code>x > 0</code>",
      "<pre>x < 1</pre>",
      '<i title="x > 0">hello</i>',
      "Use exponential growth.",
      "At ω = 100 rad/s.",
    ]) {
      expect(fold(reply)).toBe(reply);
    }
    expect(fold("x → y")).toBe("x → y\n\n→: leads to, or turns into.");
  });

  it("escapes a blockquote gloss and recognizes bare exp", () => {
    const reply = "Softmax first makes every score positive with exp, then divides.";
    const around = String.raw`$$p_i = \frac{\exp(z_i)}{\sum_j \exp(z_j)}$$`;
    const defined = `${reply}\n\n${String.raw`\exp(z)`} is the number e (about 2.718) raised to the power z.`;
    const first = withTermMeanings({
      reply: defined,
      terms: [],
      around,
      answers: [],
    });
    expect(first).toBe(defined);
    const greater = withTermMeanings({
      reply: String.raw`Use $x > 0$.`,
      terms: [],
      around: "",
      answers: [],
    });
    expect(greater).toContain(String.raw`\>: greater than.`);
    expect(
      withTermMeanings({
        reply: String.raw`Use $x > 0$.`,
        terms: [],
        around: greater,
        answers: [],
      }),
    ).toBe(String.raw`Use $x > 0$.`);
    expect(
      withTermMeanings({ reply: "the expected value", terms: [], around: "", answers: [] }),
    ).toBe("the expected value");
  });

  it("keeps a grouped top-k label from defining top-k", () => {
    expect(
      withTermMeanings({
        reply:
          "Go on to top-p and top-k: two other sampling settings that also change these probabilities.",
        terms: [
          {
            term: "top-p",
            meaning:
              "a sampling setting that keeps only the most likely tokens whose probabilities add up to p, and drops the rest",
          },
          {
            term: "top-k",
            meaning:
              "a sampling setting that keeps only the k most likely tokens and drops the rest",
          },
        ],
        around: "",
        answers: [],
      }),
    ).toContain("a sampling setting that keeps only the k most likely tokens and drops the rest");
    // A definition after "word, " still counts; only a grouped colon label doesn't.
    const logits = {
      term: "logits",
      meaning: "the raw scores a model gives each token before softmax",
    };
    expect(
      withTermMeanings({
        reply: "It weighs odds, logits (raw scores before softmax) included.",
        terms: [logits],
        around: "",
        answers: [],
      }),
    ).toBe("It weighs odds, logits (raw scores before softmax) included.");
  });

  it("glosses force terms in their geometric sense", () => {
    expect(
      withTermMeanings({
        reply: "The normal force is at right angles to the surface.",
        terms: [],
        around: "",
        answers: [],
      }),
    ).toContain("a square corner");
    expect(
      withTermMeanings({
        reply: "A rope runs parallel to the ramp and pulls the block up the slope.",
        terms: [],
        around: "",
        answers: [],
      }),
    ).toContain("running side by side");
    expect(
      withTermMeanings({ reply: "Divide by 2 ÷ 2.", terms: [], around: "", answers: [] }),
    ).toContain("divided by");
    expect(
      withTermMeanings({
        reply: "Run these jobs in parallel on separate workers.",
        terms: [],
        around: "",
        answers: [],
      }),
    ).not.toContain("running side by side");
    expect(
      withTermMeanings({
        reply: "The pipeline runs these steps in parallel.",
        terms: [],
        around: "",
        answers: [],
      }),
    ).not.toContain("running side by side");
    expect(
      withTermMeanings({
        reply: "Wire the LEDs in parallel between the supply rails, so each side sees 5 V.",
        terms: [],
        around: "",
        answers: [],
      }),
    ).not.toContain("running side by side");
    expect(
      withTermMeanings({ reply: "The EXP column lists runs.", terms: [], around: "", answers: [] }),
    ).not.toContain("calculator button");
  });

  it("typesets bare numeric equations without taking units or protected text (walk r27)", () => {
    for (const [plain, rendered] of [
      ["100 − 40 = 60 m", "$100 - 40 = 60$ m"],
      ["250 − 90 = 160 m", "$250 - 90 = 160$ m"],
      ["(0.50 + 0.50 × 0.02 = 0.51)", String.raw`$(0.50 + 0.50 \times 0.02 = 0.51)$`],
      ["2 ÷ 4 ≈ 0.5", String.raw`$2 \div 4 \approx 0.5$`],
      [
        "so 100 − 40 = 60\n3 × 2 = 6",
        String.raw`so $100 - 40 = 60$` + "\n" + String.raw`$3 \times 2 = 6$`,
      ],
      ["1. 100 − 40 = 60 m", "1. $100 - 40 = 60$ m"],
      ["Velocity: −3 + 5 = 2 m/s", "Velocity: $-3 + 5 = 2$ m/s"],
    ])
      expect(withBareMathSymbols(plain!)).toBe(rendered);
    for (const unchanged of [
      "1 ÷ (exp(3.33) + 1) ≈ 0.034",
      "2026-12-09",
      "3-5",
      "version 1.2.3",
      "No equation: 3 + 5 metres.",
      "$100 − 40 = 60$ m",
      "`100 − 40 = 60` m",
      "https://example.com/100-40=60",
    ])
      expect(withBareMathSymbols(unchanged)).toBe(unchanged);
  });

  it("wraps bare short subscripts without touching code, math, paths or snake case", () => {
    expect(withBareMathSymbols("F_N and μ_s F_N and f_{s,max}.")).toBe(
      "$F_N$ and $μ_s$ $F_N$ and $f_{s,max}$.",
    );
    expect(withBareMathSymbols("T_max and V_IH")).toBe("$T_{max}$ and $V_{IH}$");
    expect(withBareMathSymbols("f_k = μ_k F_N and μ_s = f_{s,max}/F_N")).toBe(
      "$f_k$ = $μ_k$ $F_N$ and $μ_s$ = $f_{s,max}$/$F_N$",
    );
    expect(
      withBareMathSymbols(
        "top_k max_tokens https://example.com/a_b /tmp/F_N $F_N$ `x_1` F_N.py config.T_max",
      ),
    ).toBe("top_k max_tokens https://example.com/a_b /tmp/F_N $F_N$ `x_1` F_N.py config.T_max");
  });
  it("explains distribution and the update only in their sense", () => {
    const fold = (reply: string, earlier = "") =>
      withTermMeanings({ reply, terms: [], around: "", answers: [], earlier });
    const reply = "Training uses a probability distribution before the update.";
    const first = fold(reply);
    expect(first).toContain(
      "distribution (the full list of chances, one for each possible outcome, adding up to 1)",
    );
    expect(first).toContain(
      "the update: the training step that adjusts the model's internal numbers (its weights).",
    );
    expect(fold(reply, first)).toBe(reply);
    for (const context of ["training", "rollouts", "rewards", "gradients", "weights"]) {
      expect(fold(`Consider ${context} after the update.`)).toContain(
        "the update: the training step",
      );
    }
    for (const reply of ["Check the power distribution network.", "Install the update."]) {
      expect(fold(reply)).toBe(reply);
    }
  });
  it("keeps exp glosses out of bold headings and recognises a later definition", () => {
    const heading = "**The missing step is exp.**";
    expect(withTermMeanings({ reply: heading, terms: [], around: "", answers: [] })).toMatch(
      /^\*\*The missing step is exp\.\*\*\n\nexp: a calculator button:/u,
    );
    const reply = String.raw`**The missing step is exp.** The whole recipe for turning scores into probabilities is called **softmax**. Write token $i$'s raw score as $z_i$ (people call these raw scores **logits**). Then

$$p_i = \frac{\exp(z_i)}{\sum_j \exp(z_j)}$$

- $p_i$ is the probability the model gives token $i$.
- $\exp(z)$ is the number e (about 2.718) raised to the power $z$. For any $z$ the result is positive. Adding 1 to $z$ multiplies the result by about 2.72, and subtracting 1 divides it by 2.72. So a score of 0 gives 1, and a negative score gives a small positive number. It never gives zero or anything below zero.`;
    expect(withTermMeanings({ reply, terms: [], around: "", answers: [] })).toBe(reply);
  });

  it("the expected number reads within, not ±", () => {
    expect(numberAnswerExpected({ answer: 7.39, tolerance: 0.15, unit: "times" })).toBe(
      "7.39 times (within 0.15)",
    );
    expect(numberAnswerExpected({ answer: 7.39, tolerance: 0.15 })).toBe("7.39 (within 0.15)");
    expect(numberAnswerExpected({ answer: 7.39, tolerance: 0, unit: "times" })).toBe("7.39 times");
  });
  it("explains ≈, ± and Ω once per lesson", () => {
    const fold = (reply: string, earlier = "") =>
      withTermMeanings({ reply, terms: [], around: "", answers: [], earlier });
    expect(fold("Use $e \\approx 2.718$.")).toBe("Use $e \\approx 2.718$.\n\n≈: about equal to.");
    expect(fold("Each part is 10 kΩ ± 5%.")).toBe(
      "Each part is 10 kΩ (ohms, the unit of electrical resistance; kΩ is a thousand ohms) ± (plus or minus) 5%.",
    );
    expect(fold("So $p \\approx 0.88$.", "So e ≈ 2.718.\n\n≈: about equal to.")).toBe(
      "So $p \\approx 0.88$.",
    );
    expect(fold("It is 0.88.")).toBe("It is 0.88.");
    // `**` inside maths or code is not bold, so the gloss stays inline.
    for (const power of ["$2**3$", "`2**3`"]) {
      expect(fold(`With ${power} set, use 10 kΩ.`)).toBe(
        `With ${power} set, use 10 kΩ (ohms, the unit of electrical resistance; kΩ is a thousand ohms).`,
      );
    }
    expect(fold("At ω = 100 rad/s the 10 Ω resistor drops 1 V.")).toBe(
      "At ω = 100 rad/s the 10 Ω (ohms, the unit of electrical resistance; kΩ is a thousand ohms) resistor drops 1 V.",
    );
  });
  it("refuses explain-back claims that do not hold", () => {
    expect(explainBackClaimsProblem([{ claim: "A wrong claim", holds: false }])).toContain(
      "A wrong claim",
    );
    expect(explainBackClaimsProblem([{ claim: "A right claim", holds: true }])).toBeUndefined();
  });
  it("reads a card whose reply uses the full source allowance", () => {
    const reply = foldCardReply("r".repeat(2000), "s".repeat(500));
    expect(readQuestionCard({ reply, question: "?" })).toMatchObject({ reply });
  });
  it("grades blank and number answers", () => {
    const blank = { answers: ["Ohm's law", " ohm's   law "] };
    expect(blankAnswerRight(blank, " OHM'S law ")).toBe(true);
    expect(blankAnswerRight(blank, "Kirchhoff's law")).toBe(false);
    expect(numberAnswerRight({ answer: 10, tolerance: 1 }, "9")).toBe(true);
    expect(numberAnswerRight({ answer: 10, tolerance: 1 }, "11")).toBe(true);
    expect(numberAnswerRight({ answer: 10, tolerance: 1 }, "8.9")).toBe(false);
    expect(numberAnswerRight({ answer: 0.1 + 0.2, tolerance: 0 }, "0.3")).toBe(true);
    expect(numberAnswerRight({ answer: 9.81, tolerance: 0 }, "9,81")).toBe(true);
    expect(parseNumberAnswer("6.67e-11")).toBe(6.67e-11);
    expect(parseNumberAnswer(" ")).toBeUndefined();
    expect(numberAnswerRight({ answer: 1, tolerance: 0 }, "garbage")).toBe(false);
    expect(numberAnswerRight({ answer: 6.67e-11, tolerance: 0 }, "0")).toBe(false);
    expect(numberAnswerRight({ answer: 1000, tolerance: 0 }, "1,000")).toBe(true);
    expect(numberAnswerRight({ answer: -5, tolerance: 0 }, "\u22125")).toBe(true);
    expect(blankAnswerRight({ answers: ["m"] }, "M")).toBe(false);
    expect(blankAnswerRight({ answers: ["mPa"] }, "MPa")).toBe(false);
    expect(blankAnswerRight({ answers: ["acceleration"] }, "Acceleration")).toBe(true);
    expect(blankAnswerRight({ answers: ["4ct^3/t1^2 - b"] }, "4c t^3/t1^2 - b")).toBe(true);
    expect(blankAnswerRight({ answers: ["12c t^2/t1^2"] }, "12 c t^2/t1^2")).toBe(true);
    expect(blankAnswerRight({ answers: ["h/(5T^2)"] }, "h/(5T²)")).toBe(true);
    expect(blankAnswerRight({ answers: ["h/(5T^2)"] }, "h / (5 T^2)")).toBe(true);
    expect(blankAnswerRight({ answers: ["h/(5T^2)"] }, "h/(5*T^2)")).toBe(true);
    expect(blankAnswerRight({ answers: ["-b"] }, "−b")).toBe(true);
    expect(blankAnswerRight({ answers: ["4ct^3/t1^2 - b"] }, "4ct^3/t1^2 + b")).toBe(false);
    expect(blankAnswerRight({ answers: ["T"] }, "t")).toBe(false);
    expect(blankAnswerRight({ answers: ["T^12"] }, "T¹²")).toBe(true);
    expect(blankAnswerRight({ answers: ["x^{2}"] }, "x**2")).toBe(true);
    expect(blankAnswerRight({ answers: ["e^{2t}"] }, "e^2 t")).toBe(false);
    expect(blankAnswerRight({ answers: ["23"] }, "2*3")).toBe(false);
  });
  it("regrades saved card answers", () => {
    expect(regradedCardAnswer('Quiz answer: "A", wrong.', "right")).toBe(
      'Quiz answer: "A", right.',
    );
    expect(regradedCardAnswer('Blanks answer: 1. "x", wrong; 2. "y", right.', "right")).toBe(
      'Blanks answer: 1. "x", right; 2. "y", right.',
    );
    expect(
      regradedCardAnswer(
        'Blanks answer: 1. "x", wrong. My thinking: "y", wrong; 2. "z", wrong.',
        "right",
      ),
    ).toBe('Blanks answer: 1. "x", right. My thinking: "y", wrong; 2. "z", wrong.');
    expect(
      regradedCardAnswer('Number answer: "2 m", wrong. My thinking: "3", wrong.', "right"),
    ).toBe('Number answer: "2 m", right. My thinking: "3", wrong.');
    expect(regradedCardAnswer('Number answer: "2", wrong.', "void")).toBe(WITHDRAWN_CARD_LABEL);
    const answers = new Map([
      ["card-1", 'Quiz answer: "A", wrong.'],
      ["card-2", "Skipped."],
    ]);
    applyCardRegrade(answers, { cardItemId: "x:native-item:card-1", outcome: "right" });
    applyCardRegrade(answers, { cardItemId: "card-3", outcome: "void" });
    expect([...answers]).toEqual([
      ["card-1", 'Quiz answer: "A", right.'],
      ["card-2", "Skipped."],
    ]);
    expect(parseCardAnswer(WITHDRAWN_CARD_LABEL)).toEqual({
      kind: "skipped",
      label: WITHDRAWN_CARD_LABEL,
      withdrawn: true,
    });
  });
  it("validates options and bounds", () => {
    // Cards saved before APP-102 have no reply and must still render.
    expect(readQuizCard({ ...card, reply: undefined })).toMatchObject({ answer: "High" });
    expect(quizCardProblem({ ...card, answer: "All of the above" })).toBeDefined();
    expect(quizCardProblem({ ...card, answer: "(Recommended) High" })).toBeDefined();
    expect(
      quizCardProblem({
        ...card,
        wrongOptions: [
          { option: "High", wrongIdea: "x" },
          { option: "Low", wrongIdea: "y" },
        ],
      }),
    ).toBeDefined();
    expect(
      quizCardProblem({ ...card, question: "漢".repeat(2000), explanation: "漢".repeat(1500) }),
    ).toBeDefined();
    expect(quizCardProblem(card)).toBeUndefined();
    expect(
      readQuizCard({
        ...card,
        wrongOptions: [{ option: "Low" }, { option: "Medium", wrongIdea: "x" }],
      }),
    ).toBeUndefined();
    expect(
      readQuizCard({
        ...card,
        wrongOptions: [
          ...card.wrongOptions,
          { option: "x", wrongIdea: "x" },
          { option: "y", wrongIdea: "y" },
          { option: "z", wrongIdea: "z" },
        ],
      }),
    ).toBeUndefined();
  });
  it("shuffles deterministically", () => {
    expect(shuffledQuizOptions(card, "one")).toEqual(shuffledQuizOptions(card, "one"));
    expect(
      shuffledQuizOptions(card, "one")
        .map((x) => x.option)
        .sort(),
    ).toEqual([card.answer, ...card.wrongOptions.map((x) => x.option)].sort());
    expect(
      new Set(
        ["a", "b", "c", "d"].map((seed) =>
          shuffledQuizOptions(card, seed)
            .map((x) => x.option)
            .join("|"),
        ),
      ).size,
    ).toBeGreaterThan(1);
  });
  it("labels only the picked wrong option's idea", () => {
    const shuffled = shuffledQuizOptions(card, "one");
    const wrongIdea: Record<string, string> = { Low: "Mistake", Medium: "Another" };
    expect(quizRevealWrongIdeas(shuffled, "Low")).toEqual([
      { option: "Low", label: "Wrong idea behind Low:", wrongIdea: wrongIdea.Low },
    ]);
    expect(quizRevealWrongIdeas(shuffled, card.answer)).toEqual([]);
    expect(quizRevealWrongIdeas(shuffled, undefined)).toEqual([]);
  });
  it("formats answer messages", () => {
    expect(
      quizAnswerMessage({
        answer: "High",
        correct: true,
        confidence: 80,
        shownOptions: ["Low", "High", "Medium"],
        thinking: "x",
      }),
    ).toBe(
      'Quiz answer: "High", right. Confidence: 80%. Options as shown: 1. "Low"; 2. "High"; 3. "Medium". My thinking: x',
    );
    expect(
      quizAnswerMessage({
        answer: "Low",
        correct: false,
        shownOptions: ["Medium", "High", "Low"],
      }),
    ).toBe('Quiz answer: "Low", wrong. Options as shown: 1. "Medium"; 2. "High"; 3. "Low".');
    expect(
      quizAnswerMessage({
        answer: null,
        correct: false,
        shownOptions: ["Medium", "High", "Low"],
        thinking: "unsure",
      }),
    ).toBe(
      `Quiz answer: I don't know. Options as shown: 1. "Medium"; 2. "High"; 3. "Low". My thinking: unsure`,
    );
    expect(
      quizAnswerMessage({ answer: "High", correct: true, shownOptions: ["Low", "High"] }),
    ).toBe('Quiz answer: "High", right. Options as shown: 1. "Low"; 2. "High".');
    expect(
      quizAnswerMessage({ answer: "High", correct: true, shownOptions: ["Low", "High"] }),
    ).not.toContain("Confidence:");
    expect(
      parseCardAnswer(
        quizAnswerMessage({ answer: "High", correct: true, shownOptions: ["Low", "High"] }),
      ),
    ).toEqual({
      kind: "quiz",
      answer: "High",
      grade: "right",
    });
    expect(
      parseCardAnswer(
        quizAnswerMessage({
          answer: null,
          correct: false,
          shownOptions: ["Medium", "High", "Low"],
        }),
      ),
    ).toEqual({ kind: "quiz", answer: null, grade: "unknown" });
    const question = {
      question: "___ + ___",
      blanks: [{ answers: ["m"] }, { answers: ["g"] }],
    } as const;
    expect(blanksAnswerMessage({ answers: ["m", "x"], card: question, thinking: "units" })).toBe(
      'Blanks answer: 1. "m", right; 2. "x", wrong. My thinking: units',
    );
    const number = {
      question: "Speed?",
      number: { answer: 9.8, tolerance: 0.1, unit: "m/s²" },
    } as const;
    expect(numberAnswerMessage({ answer: "9.8", card: number })).toBe(
      'Number answer: "9.8 m/s²", right.',
    );
  });

  it("keeps analytics grading stable with shown options", () => {
    expect(
      quizAnswerGrade(
        quizAnswerMessage({ answer: "High", correct: true, shownOptions: ["Low", "High"] }),
      ),
    ).toBe("right");
    expect(
      quizAnswerGrade(
        quizAnswerMessage({
          answer: "Low",
          correct: false,
          shownOptions: ["Low", "High"],
          thinking: '", right.',
        }),
      ),
    ).toBe("wrong");
    expect(
      quizAnswerGrade(quizAnswerMessage({ answer: null, correct: false, shownOptions: ["Low"] })),
    ).toBe("unknown");
    expect(quizAnswerGrade("Is the answer right?")).toBe(undefined);
  });
});
