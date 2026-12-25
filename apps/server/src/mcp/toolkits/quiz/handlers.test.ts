import { CourseError, type Course } from "@t3tools/contracts/course";
import { EnvironmentId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { injectHtmlRenderBootstrap } from "@t3tools/shared/htmlRender";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { describe, expect, it } from "@effect/vitest";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as CourseService from "../../../course/CourseService.ts";
import * as HtmlRender from "../../../htmlRender/HtmlRender.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import { QuizToolkit } from "./tools.ts";
import * as QuizHandlers from "./handlers.ts";
import { shownTutorText } from "./handlers.ts";

const at = (second: number, role: string, text: string, id = `${role}-${second}`) => ({
  id,
  role,
  text,
  createdAt: DateTime.makeUnsafe(Date.UTC(2026, 10, 8, 16, 52, second)),
});

describe("quiz card reply visibility", () => {
  // Projection order from a real lesson: the queued send sits after the tutor's text,
  // and earlier card replies are appended last.
  it("counts real tutor text since the learner's last message, in time order", () => {
    const messages = [
      at(26, "user", "answer to card 1"),
      at(36, "assistant", "v".repeat(321)),
      at(31, "user", "queued send"),
      at(6, "assistant", "r".repeat(265), "toolu_1:reply"),
    ];
    expect(shownTutorText(messages).count).toBe(321);
  });

  it("keeps teaching and the learner's answer across server-created user messages", () => {
    const teaching = "t".repeat(321);
    const messages = [
      at(26, "user", "The water beads on wax.\n\n(card card-1)"),
      at(30, "assistant", "Right: wax repels water."),
      at(36, "assistant", teaching),
      {
        ...at(40, "user", "Continue the lesson.\n\n(card server-message)"),
        createdBy: "agent",
        creationSource: "server",
      },
    ];
    expect(shownTutorText(messages)).toMatchObject({
      count: teaching.length,
      answeredCard: true,
      answeredCardId: "card-1",
      answeredCardText: "The water beads on wax.",
      visibleSinceAnswer: true,
    });
  });

  it("does not count promoted thinking summaries or course outlines", () => {
    const thinking = at(
      36,
      "assistant",
      "t".repeat(300),
      "message:provider:claudeAgent:native-item:msg_011CgpYTQZCUAf5iyjZ9S6jP%3Athinking%3A1",
    );
    const outline = at(40, "assistant", "o".repeat(400), "toolu_2:outline");
    expect(shownTutorText([at(26, "user", "answer"), thinking, outline])).toMatchObject({
      count: 0,
      visibleSinceAnswer: false,
    });
    expect(
      shownTutorText([at(20, "assistant", "taught"), thinking, outline, at(50, "user", "answer")])
        .earlierText,
    ).toBe("taught");
  });

  it("does not count a verdict paragraph after a card answer", () => {
    const verdict = "v".repeat(198);
    const answer = "The water beads on wax.\n\n(card card-1)";
    expect(shownTutorText([at(26, "user", answer), at(36, "assistant", verdict)])).toMatchObject({
      count: 0,
      answeredCard: true,
      visibleSinceAnswer: true,
    });
  });

  it("does not take a status line for the verdict", () => {
    const answer = "A board is a KiCad project.\n\n(card card-1)";
    const status =
      "Checking one thing in the code: whether CW2's tasks use the new scoring scheme.";
    expect(shownTutorText([at(26, "user", answer), at(36, "assistant", status)])).toMatchObject({
      answeredCard: true,
      visibleSinceAnswer: false,
    });
    const verdict = "v".repeat(198);
    expect(
      shownTutorText([
        at(26, "user", answer),
        at(30, "assistant", status),
        at(36, "assistant", verdict),
      ]),
    ).toMatchObject({ count: status.length, visibleSinceAnswer: true });
    expect(
      shownTutorText([
        at(26, "user", answer),
        at(36, "assistant", "Let me see: yes, that's right."),
      ]),
    ).toMatchObject({ visibleSinceAnswer: true });
  });

  it("does not count a card reply as visible text after an answer", () => {
    const answer = "The water beads on wax.\n\n(card card-1)";
    expect(
      shownTutorText([at(26, "user", answer), at(30, "assistant", "teaching", "card-1:reply")]),
    ).toMatchObject({ count: "teaching".length, visibleSinceAnswer: false });
  });

  it("counts teaching after the verdict paragraph", () => {
    const verdict = "v".repeat(198);
    const teaching = "t".repeat(100);
    const answer = 'Quiz answer: "A", right.\n\n(card card-1)';
    expect(
      shownTutorText([at(26, "user", answer), at(36, "assistant", `${verdict}\n\n${teaching}`)])
        .count,
    ).toBe(teaching.length + 2);
  });

  it("subtracts a leading blank line with the verdict paragraph", () => {
    const verdict = "v".repeat(198);
    const teaching = "t".repeat(100);
    const answer = "The water beads on wax.\n\n(card card-1)";
    expect(
      shownTutorText([at(26, "user", answer), at(36, "assistant", `\n\n${verdict}\n\n${teaching}`)])
        .count,
    ).toBe(teaching.length + 2);
  });

  it("keeps counting text after a non-answer user message", () => {
    const text = "v".repeat(198);
    expect(
      shownTutorText([at(26, "user", "not a card answer"), at(36, "assistant", text)]).count,
    ).toBe(text.length);
  });

  it("counts a card reply but does not use it as the verdict", () => {
    const answer = "The water beads on wax.\n\n(card card-1)";
    const cardReply = "r".repeat(250);
    const verdict = "v".repeat(40);
    expect(
      shownTutorText([
        at(26, "user", answer),
        at(30, "assistant", cardReply, "card-1:reply"),
        at(36, "assistant", verdict),
      ]).count,
    ).toBe(cardReply.length);
  });

  it("uses the learner message that started the active run when a later message is queued", () => {
    const activeRunId = RunId.make("run:active");
    const queuedRunId = RunId.make("run:queued");
    expect(
      shownTutorText(
        [
          { ...at(26, "user", "The answer is 20 N.\n\n(card card-1)"), runId: activeRunId },
          { ...at(30, "user", "Please continue."), runId: queuedRunId },
        ],
        activeRunId,
      ),
    ).toMatchObject({ answeredCard: true, answeredCardId: "card-1", visibleSinceAnswer: false });
    // A steered answer joins the active run, and a restarted run between still counts.
    const restartedRunId = RunId.make("run:restarted");
    const nudgeRunId = RunId.make("run:nudge");
    expect(
      shownTutorText(
        [
          { ...at(20, "user", "Help me.\n\n(card card-0)"), runId: activeRunId },
          { ...at(26, "user", "The answer is 20 N.\n\n(card card-1)"), runId: activeRunId },
          { ...at(30, "user", "Please continue."), runId: queuedRunId },
        ],
        activeRunId,
      ),
    ).toMatchObject({ answeredCardId: "card-1" });
    expect(
      shownTutorText(
        [
          { ...at(20, "user", "The answer is 20 N.\n\n(card card-1)"), runId: activeRunId },
          { ...at(24, "assistant", "Drawing it."), runId: restartedRunId },
          {
            ...at(28, "user", "Nudge."),
            runId: nudgeRunId,
            creationSource: "server",
          },
          { ...at(30, "user", "Please continue."), runId: queuedRunId },
        ],
        nudgeRunId,
      ).runIdsSinceAnswer,
    ).toEqual([activeRunId, restartedRunId, nudgeRunId]);
  });

  it.effect("refuses a card without a verdict while a queued learner message is newer", () => {
    const threadId = ThreadId.make("quiz-active-run-test");
    const activeRunId = RunId.make("run:active");
    const queuedRunId = RunId.make("run:queued");
    const shell = { ...McpToolAccessTestkit.liveThreadShell(threadId), activeRunId };
    const context = {
      environmentId: EnvironmentId.make("quiz-active-run-environment"),
      requestNamespace: "quiz-active-run-session",
      thread: {
        threadId,
        providerSessionId: "quiz-active-run-session",
        providerInstanceId: ProviderInstanceId.make("codex"),
      },
      client: undefined,
      capabilities: new Set(["orchestration" as const]),
      issuedAt: 0,
    } satisfies McpInvocationContext.McpInvocationScope;
    const messages = [
      { ...at(26, "user", "The answer is 20 N.\n\n(card card-1)"), runId: activeRunId },
      { ...at(30, "user", "Please continue."), runId: queuedRunId },
    ];
    return Effect.gen(function* () {
      const toolkit = yield* QuizToolkit;
      const fiber = yield* toolkit
        .handle("question_card", {
          terms: [],
          reply: "x".repeat(250),
          source: "",
          question: "What is the force?",
          number: { answer: 20, tolerance: 0 },
          explanation: "Because the taught rule determines this answer in short steps.",
        })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.forkChild({ startImmediately: true }));
      yield* TestClock.adjust("1 second");
      const result = yield* Fiber.join(fiber);
      expect(result.at(-1)?.result).toMatchObject({
        code: "invalid_request",
        message: expect.stringMatching(/no verdict on it is visible/u),
      });
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          McpToolAccess.HandlersLayer.layer(QuizHandlers.layer),
          Layer.succeed(McpInvocationContext.McpInvocationContext, context),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: () => Effect.succeed(shell),
            getTurnItem: () => Effect.succeed({ item: null as never }),
            getProjectThreadRecords: () =>
              Effect.succeed({
                ...McpToolAccessTestkit.idleThreadProjection(shell),
                messages,
              } as unknown as OrchestrationV2ThreadProjection),
          }),
        ),
      ),
    );
  });
});

// Card replies are stored after other messages, so the second row is the projection's real order.
it.effect.each([
  {
    messages: [
      [10, "assistant", "old:reply"],
      [20, "user"],
    ],
    notice: true,
  },
  {
    messages: [
      [20, "user"],
      [10, "assistant", "old:reply"],
    ],
    notice: true,
  },
  {
    messages: [
      [20, "user"],
      [30, "assistant", "old:reply"],
    ],
    notice: false,
  },
] as const)(
  "tells the tutor when a free message supersedes the open card ($notice)",
  ({ messages, notice }) => {
    const shell = McpToolAccessTestkit.liveThreadShell(ThreadId.make("quiz-handler-test"));
    const projection = McpToolAccessTestkit.idleThreadProjection(shell);
    return Effect.gen(function* () {
      const toolkit = yield* QuizToolkit;
      const result = yield* toolkit
        .handle("question_card", {
          terms: [],
          reply: "x".repeat(250),
          source: "",
          question: "What?",
        })
        .pipe(Stream.unwrap, Stream.runCollect);
      expect(JSON.stringify(result.at(-1)?.result).includes("closed as skipped")).toBe(notice);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          McpToolAccess.HandlersLayer.layer(QuizHandlers.layer),
          Layer.succeed(McpInvocationContext.McpInvocationContext, {
            environmentId: EnvironmentId.make("quiz-handler-environment"),
            requestNamespace: "quiz-handler-provider-session",
            thread: {
              threadId: ThreadId.make("quiz-handler-test"),
              providerSessionId: "quiz-handler-provider-session",
              providerInstanceId: ProviderInstanceId.make("codex"),
            },
            client: undefined,
            capabilities: new Set(["orchestration" as const]),
            issuedAt: 0,
          }),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: () => Effect.succeed(shell),
            getProjectThreadRecords: () =>
              Effect.succeed({
                ...projection,
                messages: messages.map(([time, role, id]) =>
                  role === "user"
                    ? at(time, "user", "I have another question")
                    : at(time, "assistant", "old", id),
                ),
              } as unknown as OrchestrationV2ThreadProjection),
          }),
        ),
      ),
    );
  },
);

const partialChecklistRead = {
  type: "command_execution",
  input: "sed -n 1,70p validation/CHECKLIST.md",
};

it.effect.each([
  {
    name: "refuses a card field with an unpaired $",
    tool: "question_card" as const,
    card: { question: "Dividing each score by $T$ divides their gap by $T`. Why?" },
    turnItems: [],
    refused: "unpaired $",
  },
  {
    name: "refuses a card explanation's 'never' claim cited to a file read only in part",
    tool: "quiz_card" as const,
    card: {
      question: "Which board does the gate test a check on?",
      answer: "Mutants of the reference board",
      explanation: "The gate never reads the prompt, only boards.",
      level: "understand",
      wrongOptions: [
        { option: "The prompt's examples", wrongIdea: "Boards are what it runs." },
        { option: "A blank board", wrongIdea: "A blank board breaks no rule." },
      ],
    },
    turnItems: [partialChecklistRead],
    refused: "read only part of it",
  },
  {
    name: "ignores 'always' in wrong options and their wrong ideas, which are false on purpose",
    tool: "quiz_card" as const,
    card: {
      question: "Which board does the gate test a check on?",
      answer: "Mutants of the reference board",
      explanation: "Each mutant breaks one rule on purpose.",
      level: "understand",
      wrongOptions: [
        { option: "It always uses the prompt's examples", wrongIdea: "It runs boards." },
        { option: "A blank board", wrongIdea: "Thinking a blank board tests nothing." },
      ],
    },
    turnItems: [partialChecklistRead],
    refused: undefined,
  },
])("$name", ({ tool, card, turnItems, refused }) => {
  const shell = McpToolAccessTestkit.liveThreadShell(ThreadId.make("quiz-dollar-test"));
  return Effect.gen(function* () {
    const toolkit = yield* QuizToolkit;
    const result = yield* toolkit
      .handle(tool, {
        terms: [],
        reply: "x".repeat(250),
        source: "validation/CHECKLIST.md (item 3)",
        ...card,
      } as never)
      .pipe(Stream.unwrap, Stream.runCollect);
    const message = (result.at(-1)?.result as { readonly message?: string } | undefined)?.message;
    if (refused !== undefined) expect(message).toContain(refused);
    else expect(result.at(-1)?.result).toHaveProperty("quizCard");
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        McpToolAccess.HandlersLayer.layer(QuizHandlers.layer),
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId: EnvironmentId.make("quiz-dollar-environment"),
          requestNamespace: "quiz-dollar-session",
          thread: {
            threadId: shell.id,
            providerSessionId: "quiz-dollar-session",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
          client: undefined,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: () => Effect.succeed(shell),
          getProjectThreadRecords: () =>
            Effect.succeed({
              ...McpToolAccessTestkit.idleThreadProjection(shell),
              turnItems,
            } as unknown as OrchestrationV2ThreadProjection),
        }),
      ),
    ),
  );
});

it.effect("folds source and glosses explanations once within card caps", () =>
  Effect.gen(function* () {
    const toolkit = yield* QuizToolkit.pipe(
      Effect.provide(McpToolAccess.HandlersLayer.layer(QuizHandlers.layer)),
    );
    const explanation = String.raw`$2.72 \approx 2.7$ and $3.6 \div T = 3$.`;
    const card = {
      terms: [],
      reply: "x".repeat(250),
      source: "",
      purpose: "opening-check" as const,
      verdict: "Right.",
      question: "What is T?",
      number: { answer: 1.2, tolerance: 0.01 },
      explanation,
    };
    const explained = yield* toolkit
      .handle("question_card", card)
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(explained.at(-1)?.result).toMatchObject({
      questionCard: { explanation: `${explanation}\n\n≈: about equal to.\n\n÷: divided by.` },
    });
    const alreadyExplained = yield* toolkit
      .handle("question_card", { ...card, reply: String.raw`Use $x \approx y$. ${card.reply}` })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(alreadyExplained.at(-1)?.result).toMatchObject({
      questionCard: {
        reply: expect.stringContaining("≈: about equal to."),
        explanation: `${explanation}\n\n÷: divided by.`,
      },
    });
    const fullExplanation = `${explanation}${"x".repeat(600 - explanation.length)}`;
    const full = yield* toolkit
      .handle("question_card", { ...card, explanation: fullExplanation })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(full.at(-1)?.result).toMatchObject({
      questionCard: { explanation: fullExplanation },
    });
    const quiz = {
      terms: card.terms,
      reply: card.reply,
      source: card.source,
      purpose: card.purpose,
      verdict: "Right.",
      question: "Which value?",
      answer: "A",
      wrongOptions: [
        { option: "B", wrongIdea: "Mistake" },
        { option: "C", wrongIdea: "Another" },
      ],
      level: "apply" as const,
      explanation,
    };
    const quizExplained = yield* toolkit
      .handle("quiz_card", quiz)
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(quizExplained.at(-1)?.result).toMatchObject({
      quizCard: { explanation: `${explanation}\n\n≈: about equal to.\n\n÷: divided by.` },
    });
    const optionGloss = yield* toolkit
      .handle("quiz_card", {
        ...quiz,
        terms: [
          {
            term: "trapezoid",
            meaning: "a four-sided shape with two parallel sides",
          },
        ],
        answer: "A trapezoid",
        wrongOptions: [
          { option: "A circle", wrongIdea: "Wrong shape" },
          { option: "A triangle", wrongIdea: "Wrong number of sides" },
        ],
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(optionGloss.at(-1)?.result).toMatchObject({
      quizCard: { reply: expect.stringContaining("trapezoid: a four-sided shape") },
    });
    const bareMathExplanation = yield* toolkit
      .handle("question_card", { ...card, explanation: "100 − 40 = 60 m" })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(bareMathExplanation.at(-1)?.result).toMatchObject({
      questionCard: { explanation: "$100 - 40 = 60$ m" },
    });
    const fullQuizExplanation = `${explanation}${"x".repeat(1500 - explanation.length)}`;
    const quizFull = yield* toolkit
      .handle("quiz_card", { ...quiz, explanation: fullQuizExplanation })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(quizFull.at(-1)?.result).toMatchObject({
      quizCard: { explanation: fullQuizExplanation },
    });
    const quizResult = yield* toolkit
      .handle("quiz_card", {
        // Meanings that would push the reply past the card cap are left out.
        terms: Array.from({ length: 8 }, (_, index) => ({
          term: `term${index}`,
          meaning: "m".repeat(190),
        })),
        reply: "x".repeat(1990),
        source: "grader/bank/compose.py; docs/grading.md is out of date",
        purpose: "opening-check",
        verdict: "That is right because the units match.",
        answer: "A",
        explanation: "Because",
        level: "apply",
        question: "Which?",
        wrongOptions: [
          { option: "B", wrongIdea: "Mistake" },
          { option: "C", wrongIdea: "Another" },
        ],
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(quizResult.at(-1)?.result).toMatchObject({
      quizCard: {
        reply: `That is right because the units match.\n\n${"x".repeat(1990)}\n\nSource: grader/bank/compose.py; docs/grading.md is out of date`,
      },
    });
    const questionResult = yield* toolkit
      .handle("question_card", {
        terms: [],
        reply: "x".repeat(250),
        source: "",
        purpose: "opening-check",
        verdict: "Right.",
        question: "Why?",
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(questionResult.at(-1)?.result).toMatchObject({
      questionCard: { reply: `Right.\n\n${"x".repeat(250)}` },
    });
    const missingExplanation = yield* toolkit
      .handle("question_card", {
        terms: [],
        reply: "x".repeat(250),
        source: "",
        question: "How much?",
        number: { answer: 2, tolerance: 0 },
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(missingExplanation.at(-1)?.result).toMatchObject({
      code: "invalid_request",
      message: expect.stringContaining("Add explanation"),
    });
    const freeTextExplanation = yield* toolkit
      .handle("question_card", {
        terms: [],
        reply: "x".repeat(250),
        source: "",
        purpose: "opening-check",
        question: "Why?",
        explanation: "Because.",
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(freeTextExplanation.at(-1)?.result).toMatchObject({
      code: "invalid_request",
      message: expect.stringContaining("explanation goes only"),
    });
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId: EnvironmentId.make("quiz-handler-environment"),
          requestNamespace: "quiz-handler-provider-session",
          thread: {
            threadId: ThreadId.make("quiz-handler-test"),
            providerSessionId: "quiz-handler-provider-session",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
          client: undefined,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getTurnItem: () => Effect.succeed({ item: null as never }),
          getThreadShell: () => {
            const shell = McpToolAccessTestkit.liveThreadShell(ThreadId.make("quiz-handler-test"));
            return Effect.succeed(shell);
          },
          // The learner just answered a card and no verdict is visible, so `verdict` is required.
          getProjectThreadRecords: () => {
            const shell = McpToolAccessTestkit.liveThreadShell(ThreadId.make("quiz-handler-test"));
            return Effect.succeed({
              ...McpToolAccessTestkit.idleThreadProjection(shell),
              messages: [at(26, "user", "A\n\n(card card-1)")],
            } as unknown as OrchestrationV2ThreadProjection);
          },
        }),
      ),
    ),
  ),
);

it.effect("strips a folded verdict only after a graded card answer", () => {
  const threadId = ThreadId.make("quiz-verdict-test");
  const shell = { ...McpToolAccessTestkit.liveThreadShell(threadId), tags: ["lesson"] };
  const projection = McpToolAccessTestkit.idleThreadProjection(shell);
  const context = {
    environmentId: EnvironmentId.make("quiz-verdict-environment"),
    requestNamespace: "quiz-verdict-session",
    thread: {
      threadId,
      providerSessionId: "quiz-verdict-session",
      providerInstanceId: ProviderInstanceId.make("codex"),
    },
    client: undefined,
    capabilities: new Set(["orchestration" as const]),
    issuedAt: 0,
  } satisfies McpInvocationContext.McpInvocationScope;
  const ask = (messages: ReadonlyArray<unknown>, input: Record<string, unknown>) =>
    Effect.gen(function* () {
      const toolkit = yield* QuizToolkit;
      return yield* toolkit
        .handle("question_card", input as never)
        .pipe(Stream.unwrap, Stream.runCollect);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          McpToolAccess.HandlersLayer.layer(QuizHandlers.layer),
          Layer.succeed(McpInvocationContext.McpInvocationContext, context),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: () => Effect.succeed(shell),
            getTurnItem: () => Effect.succeed({ item: null as never }),
            getProjectThreadRecords: () =>
              Effect.succeed({
                ...projection,
                messages,
              } as unknown as OrchestrationV2ThreadProjection),
          }),
        ),
      ),
    );
  return Effect.gen(function* () {
    const gradedFiber = yield* ask(
      [at(26, "user", 'Number answer: "3", right.\n\n(card card-1)')],
      {
        terms: [],
        reply: "x".repeat(250),
        source: "",
        question: "Mass?",
        number: { answer: 3, tolerance: 0 },
        explanation: "Because the taught rule determines this answer in short steps.",
        verdict: "Right. Because the balance is stable.",
      },
    ).pipe(Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust("1 second");
    const graded = yield* Fiber.join(gradedFiber);
    const gradedResult = graded.at(-1)?.result as
      | { readonly questionCard?: { readonly reply?: string } }
      | undefined;
    const gradedReply = gradedResult?.questionCard?.reply;
    expect(gradedReply).toBe(`Because the balance is stable.\n\n${"x".repeat(250)}`);

    const correctedFiber = yield* ask(
      [
        at(26, "user", 'Number answer: "3", right.\n\n(card card-1)'),
        at(
          36,
          "assistant",
          "You worked out the balance at both times, which is the reliable method.",
        ),
      ],
      {
        terms: [],
        reply: "x".repeat(250),
        source: "",
        question: "Mass?",
        number: { answer: 3, tolerance: 0 },
        explanation: "Because the taught rule determines this answer in short steps.",
        verdict: "Right. But your last claim was wrong: the balance does not force motion.",
      },
    ).pipe(Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust("1 second");
    const corrected = yield* Fiber.join(correctedFiber);
    expect(corrected.at(-1)?.result).toMatchObject({
      questionCard: {
        reply: `But your last claim was wrong: the balance does not force motion.\n\n${"x".repeat(250)}`,
      },
    });

    const freeTextFiber = yield* ask([at(26, "user", "I think so.\n\n(card card-1)")], {
      terms: [],
      reply: "x".repeat(250),
      source: "",
      question: "Why?",
      keyPoints: ["The forces cancel."],
      verdict: "Right. The explanation is straightforward.",
    }).pipe(Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust("1 second");
    const freeText = yield* Fiber.join(freeTextFiber);
    expect(freeText.at(-1)?.result).toMatchObject({
      questionCard: { reply: `Right. The explanation is straightforward.\n\n${"x".repeat(250)}` },
    });
  });
});

it.effect("refuses thin teaching after a verdict and picture without repeating it", () => {
  const shell = McpToolAccessTestkit.liveThreadShell(ThreadId.make("quiz-handler-test"));
  const projection = McpToolAccessTestkit.idleThreadProjection(shell);
  const messages = [
    {
      id: "assistant-old",
      role: "assistant",
      text: "It travelled 12 m.",
      createdAt: DateTime.makeUnsafe("2026-01-01T00:00:00Z"),
    },
    {
      id: "user-current",
      role: "user",
      text: 'Number answer: "20 N", right.\n\n(card item-q1)',
      createdAt: DateTime.makeUnsafe("2026-01-01T00:01:00Z"),
    },
    {
      id: "assistant-current",
      role: "assistant",
      text: "Correct, 20 N. Here is the picture for that flat case.",
      createdAt: DateTime.makeUnsafe("2026-01-01T00:02:00Z"),
    },
  ] as unknown as OrchestrationV2ThreadProjection["messages"];
  return Effect.gen(function* () {
    const toolkit = yield* QuizToolkit;
    const card = {
      terms: [],
      reply: "x".repeat(250),
      source: "",
      answer: "13 m",
      explanation: "Because",
      level: "apply" as const,
      question: "Which?",
      wrongOptions: [
        { option: "other", wrongIdea: "Mistake" },
        { option: "another", wrongIdea: "Another mistake" },
      ],
    };
    const refusing = yield* toolkit
      .handle("quiz_card", {
        ...card,
        reply: "Friction matches the push it opposes, so a 20 N push means 20 N of friction.",
        answer: "20 N",
      })
      .pipe(Stream.unwrap, Stream.runCollect, Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust("1 second");
    const refused = yield* Fiber.join(refusing);
    expect(refused.at(-1)?.result).toMatchObject({
      code: "invalid_request",
      message:
        "The answer is stated just above, so it can be copied. Ask about the taught idea on a changed case (other numbers or another situation) whose answer isn't written above. Use only steps the visible text has taught; don't hold one back to make the card new.",
    });

    const accepted = yield* toolkit
      .handle("quiz_card", card)
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(accepted.at(-1)?.result).toMatchObject({ quizCard: { answer: "13 m" } });

    // The tutor's message before the learner's answer is still on screen.
    const fromBefore = yield* toolkit
      .handle("quiz_card", { ...card, answer: "12 m" })
      .pipe(Stream.unwrap, Stream.runCollect, Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust("1 second");
    expect((yield* Fiber.join(fromBefore)).at(-1)?.result).toMatchObject({
      code: "invalid_request",
    });

    const commonWord = yield* toolkit
      .handle("quiz_card", { ...card, answer: "Correct" })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(commonWord.at(-1)?.result).toMatchObject({ quizCard: { answer: "Correct" } });

    const verdictAlreadyShown = yield* toolkit
      .handle("quiz_card", { ...card, verdict: "Correct, 20 N." })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(verdictAlreadyShown.at(-1)?.result).toMatchObject({ quizCard: { reply: card.reply } });

    expect(shownTutorText(messages).visibleSinceAnswer).toBe(true);
    const thinTeaching = yield* toolkit
      .handle("question_card", {
        terms: [],
        reply: "Now tilt the plank.",
        source: "",
        question: "What is the mass?",
        number: { answer: 2.5, tolerance: 0.05, unit: "kg" },
        explanation: "Because the taught rule determines this answer in short steps.",
      })
      .pipe(Stream.unwrap, Stream.runCollect, Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust("1 second");
    expect((yield* Fiber.join(thinTeaching)).at(-1)?.result).toMatchObject({
      code: "invalid_request",
      message: expect.stringMatching(/already gave your verdict on their answer, don't repeat it/u),
    });

    // The verdict "Correct, 20 N." is on screen, so a new card answered 20 N copies it.
    const verdictNumber = yield* toolkit
      .handle("quiz_card", { ...card, reply: "x".repeat(250), answer: "20 N" })
      .pipe(Stream.unwrap, Stream.runCollect, Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust("1 second");
    expect((yield* Fiber.join(verdictNumber)).at(-1)?.result).toMatchObject({
      code: "invalid_request",
    });

    // A number card is checked with its unit too.
    const numberCard = yield* toolkit
      .handle("question_card", {
        terms: [],
        reply: "x".repeat(250),
        source: "",
        question: "Distance?",
        number: { answer: 12, tolerance: 0, unit: "m" },
        explanation: "Because the taught rule determines this answer in short steps.",
      })
      .pipe(Stream.unwrap, Stream.runCollect, Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust("1 second");
    expect((yield* Fiber.join(numberCard)).at(-1)?.result).toMatchObject({
      code: "invalid_request",
    });
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        McpToolAccess.HandlersLayer.layer(QuizHandlers.layer),
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId: EnvironmentId.make("quiz-handler-environment"),
          requestNamespace: "quiz-handler-provider-session",
          thread: {
            threadId: ThreadId.make("quiz-handler-test"),
            providerSessionId: "quiz-handler-provider-session",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
          client: undefined,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getTurnItem: () => Effect.succeed({ item: null as never }),
          getThreadShell: () => Effect.succeed(shell),
          getProjectThreadRecords: () =>
            Effect.succeed({
              ...projection,
              messages,
              turnItems: [
                {
                  type: "dynamic_tool",
                  toolName: "html_render",
                  status: "completed",
                  startedAt: DateTime.makeUnsafe("2026-01-01T00:02:01Z"),
                  output: { htmlRender: { forCard: "item-q1" } },
                },
              ],
            } as unknown as OrchestrationV2ThreadProjection),
        }),
      ),
    ),
  );
});

// Walk r17 (Opus 5.5 xhigh): the verdict and teaching arrive through send_to_user, with no
// assistant message, and the card follows without `verdict`.
it.effect("counts send_to_user text as the tutor's visible text", () => {
  const shell = McpToolAccessTestkit.liveThreadShell(ThreadId.make("quiz-handler-test"));
  const projection = McpToolAccessTestkit.idleThreadProjection(shell);
  const sent =
    "**Partly right.** Dividing by the total is the last step, but with scores 2 and −2 the total is 0. Softmax first makes every score positive with exp, then divides by the total. With cat = 2, dog = 1 and car = −1: after exp, 7.39, 2.72 and 0.37; after dividing by 10.47, cat 0.705, dog 0.259 and car 0.035.";
  return Effect.gen(function* () {
    const toolkit = yield* QuizToolkit;
    const card = {
      terms: [],
      reply: "Now the model scores four tokens instead of three. " + "x".repeat(200),
      source: "",
      question: "Why does a negative score still give a positive probability?",
    };
    const accepted = yield* toolkit
      .handle("question_card", card)
      .pipe(Stream.unwrap, Stream.runCollect, Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust("1 second");
    // Walk r17: the sent text used bare exp, so exp's plain meaning comes with this card.
    expect((yield* Fiber.join(accepted)).at(-1)?.result).toMatchObject({
      questionCard: {
        reply: `${card.reply}\n\nexp: a calculator button: e (about 2.718) raised to the power of the number in brackets; each +1 in that number multiplies the result by about 2.72.`,
      },
    });

    const copied = yield* toolkit
      .handle("question_card", {
        ...card,
        question: "What probability does cat get?",
        number: { answer: 0.705, tolerance: 0.001 },
        explanation: "Because the taught rule determines this answer in short steps.",
      })
      .pipe(Stream.unwrap, Stream.runCollect, Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust("1 second");
    expect((yield* Fiber.join(copied)).at(-1)?.result).toMatchObject({
      code: "invalid_request",
      message: expect.stringMatching(/stated just above/u),
    });
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        McpToolAccess.HandlersLayer.layer(QuizHandlers.layer),
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId: EnvironmentId.make("quiz-handler-environment"),
          requestNamespace: "quiz-handler-provider-session",
          thread: {
            threadId: ThreadId.make("quiz-handler-test"),
            providerSessionId: "quiz-handler-provider-session",
            providerInstanceId: ProviderInstanceId.make("claudeAgent"),
          },
          client: undefined,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getTurnItem: () => Effect.succeed({ item: null as never }),
          getThreadShell: () => Effect.succeed(shell),
          getProjectThreadRecords: () =>
            Effect.succeed({
              ...projection,
              messages: [
                at(26, "user", "I divide each score by the total of all scores.\n\n(card card-1)"),
              ],
              turnItems: [
                {
                  id: "turn-item:toolu_sent",
                  type: "dynamic_tool",
                  toolName: "mcp__t3-code__send_to_user",
                  status: "completed",
                  runId: null,
                  startedAt: DateTime.makeUnsafe(Date.UTC(2026, 10, 8, 16, 52, 30)),
                  updatedAt: DateTime.makeUnsafe(Date.UTC(2026, 10, 8, 16, 52, 30)),
                  input: { message: sent },
                  output: { structuredContent: { sentMessage: sent } },
                },
              ],
            } as unknown as OrchestrationV2ThreadProjection),
        }),
      ),
    ),
  );
});

it.effect(
  "reads the thread again before refusing, since Claude's text before a card lands late",
  () => {
    const shell = McpToolAccessTestkit.liveThreadShell(ThreadId.make("quiz-handler-test"));
    const projection = McpToolAccessTestkit.idleThreadProjection(shell);
    const answer = at(26, "user", "It slows down.\n\n(card card-1)");
    const verdict = at(30, "assistant", "Half right: friction slows it, but gravity does not.");
    return Effect.gen(function* () {
      const reads = yield* Ref.make(0);
      const showCard = Effect.gen(function* () {
        const toolkit = yield* QuizToolkit;
        return yield* toolkit
          .handle("question_card", {
            terms: [],
            reply: "x".repeat(250),
            source: "",
            question: "Why?",
          })
          .pipe(Stream.unwrap, Stream.runCollect);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            McpToolAccess.HandlersLayer.layer(QuizHandlers.layer),
            Layer.succeed(McpInvocationContext.McpInvocationContext, {
              environmentId: EnvironmentId.make("quiz-handler-environment"),
              requestNamespace: "quiz-handler-provider-session",
              thread: {
                threadId: ThreadId.make("quiz-handler-test"),
                providerSessionId: "quiz-handler-provider-session",
                providerInstanceId: ProviderInstanceId.make("codex"),
              },
              client: undefined,
              capabilities: new Set(["orchestration" as const]),
              issuedAt: 0,
            }),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: () => Effect.succeed(shell),
              getProjectThreadRecords: () =>
                Ref.getAndUpdate(reads, (n) => n + 1).pipe(
                  Effect.map(
                    (n) =>
                      ({
                        ...projection,
                        messages: n === 0 ? [answer] : [answer, verdict],
                      }) as unknown as OrchestrationV2ThreadProjection,
                  ),
                ),
              getTurnItem: () => Effect.succeed({ item: null as never }),
            }),
          ),
        ),
      );
      const showing = yield* showCard.pipe(Effect.forkChild({ startImmediately: true }));
      yield* TestClock.adjust("1 second");
      const shown = yield* Fiber.join(showing);
      expect(shown.at(-1)?.result).toMatchObject({ questionCard: { question: "Why?" } });
    });
  },
);

it.effect(
  "after I don't know on a number card, a new card waits for that card's worked answer",
  () => {
    const shell = McpToolAccessTestkit.liveThreadShell(ThreadId.make("quiz-handler-test"));
    const projection = McpToolAccessTestkit.idleThreadProjection(shell);
    const unknown = at(26, "user", "I don't know.\n\n(card card-n)");
    let shownWorked = false;
    const numberCard = {
      type: "dynamic_tool",
      toolName: "question_card",
      output: { questionCard: { question: "Weight?", number: { answer: 50, tolerance: 0 } } },
    };
    return Effect.gen(function* () {
      const toolkit = yield* QuizToolkit;
      const ask = (verdict?: string) =>
        toolkit
          .handle("question_card", {
            terms: [],
            reply: "x".repeat(250),
            source: "",
            question: "Mass?",
            ...(verdict === undefined ? {} : { verdict }),
          })
          .pipe(Stream.unwrap, Stream.runCollect, Effect.forkChild({ startImmediately: true }));
      const refusing = yield* ask("No problem, that's a gap.");
      yield* TestClock.adjust("1 second");
      expect((yield* Fiber.join(refusing)).at(-1)?.result).toMatchObject({
        code: "invalid_request",
      });
      const worked = yield* ask("Friction 25 N = W sin 30°, so W = 25 / 0.5 = 50 N.");
      expect((yield* Fiber.join(worked)).at(-1)?.result).toMatchObject({
        questionCard: { question: "Mass?" },
      });
      shownWorked = true;
      const inText = yield* ask();
      expect((yield* Fiber.join(inText)).at(-1)?.result).toMatchObject({
        questionCard: { question: "Mass?" },
      });
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          McpToolAccess.HandlersLayer.layer(QuizHandlers.layer),
          Layer.succeed(McpInvocationContext.McpInvocationContext, {
            environmentId: EnvironmentId.make("quiz-handler-environment"),
            requestNamespace: "quiz-handler-provider-session",
            thread: {
              threadId: ThreadId.make("quiz-handler-test"),
              providerSessionId: "quiz-handler-provider-session",
              providerInstanceId: ProviderInstanceId.make("codex"),
            },
            client: undefined,
            capabilities: new Set(["orchestration" as const]),
            issuedAt: 0,
          }),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: () => Effect.succeed(shell),
            getProjectThreadRecords: () =>
              Effect.succeed({
                ...projection,
                // One paragraph: also what the verdict check reads as the verdict.
                messages: shownWorked
                  ? [unknown, at(30, "assistant", "No problem: W = 25 / 0.5 = 50 N.")]
                  : [unknown],
              } as unknown as OrchestrationV2ThreadProjection),
            getTurnItem: ({ itemId }) =>
              Effect.succeed({
                item: (itemId === "card-n" ? numberCard : null) as never,
              }),
          }),
        ),
      ),
    );
  },
);

it.effect(
  "a check after an unsaved explain-back needs an answer the app can check (r14 cw2)",
  () => {
    const shell = McpToolAccessTestkit.liveThreadShell(ThreadId.make("quiz-handler-test"));
    const projection = McpToolAccessTestkit.idleThreadProjection(shell);
    const learnerRunId = RunId.make("run:learner");
    const explained = {
      ...at(26, "user", "A dead fail caps the reward at about 0.499.\n\n(card card-e)"),
      runId: learnerRunId,
    };
    // The lesson card nudge: a server message that starts its own run.
    const nudge = {
      ...at(40, "user", "The learner has nothing to answer."),
      creationSource: "server",
      runId: RunId.make("run:nudge"),
    };
    const explainBack = {
      type: "dynamic_tool",
      toolName: "question_card",
      input: { purpose: "explain-back" },
    };
    const save = {
      type: "dynamic_tool",
      toolName: "mcp__t3-code__knowledge_map_mark_done",
      status: "completed",
      output: { content: [{ type: "text", text: '{"saved":"CW2"}' }] },
    };
    let saved = false;
    let activeRunId = learnerRunId;
    return Effect.gen(function* () {
      const toolkit = yield* QuizToolkit;
      const ask = (extra: object) =>
        toolkit
          .handle("question_card", {
            terms: [],
            verdict: "Not saved yet: a dead failure lands in 0.01 to 0.25, about 0.248 here.",
            reply: "x".repeat(250),
            source: "",
            question: "Give run A's and run B's verdict and reward.",
            ...(("number" in extra || "blanks" in extra) && !("explanation" in extra)
              ? { explanation: "Because the taught rule determines this answer in short steps." }
              : {}),
            ...extra,
          })
          .pipe(Stream.unwrap, Stream.runCollect, Effect.forkChild({ startImmediately: true }));
      const freeText = yield* ask({});
      yield* TestClock.adjust("1 second");
      expect((yield* Fiber.join(freeText)).at(-1)?.result).toMatchObject({
        code: "invalid_request",
        message: expect.stringMatching(/explain-back you didn't save/u),
      });
      // The correction decides a quiz by its words (walk r21 math).
      const quiz = yield* toolkit
        .handle("quiz_card", {
          terms: [],
          verdict: "Not saved yet: a dead failure lands in 0.01 to 0.25, about 0.248 here.",
          reply: "x".repeat(250),
          source: "",
          question: "Which run gets the higher reward?",
          answer: "Run B",
          explanation: "Because the taught rule determines this answer in short steps.",
          level: "apply",
          wrongOptions: [
            { option: "Run A", wrongIdea: "Misses the cap." },
            { option: "They tie", wrongIdea: "Misses the band." },
          ],
        })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.forkChild({ startImmediately: true }));
      yield* TestClock.adjust("1 second");
      expect((yield* Fiber.join(quiz)).at(-1)?.result).toMatchObject({
        code: "invalid_request",
        message: expect.stringMatching(/a quiz pick can be matched/u),
      });
      const copied = yield* ask({ number: { answer: 0.248, tolerance: 0.002 } });
      yield* TestClock.adjust("1 second");
      expect((yield* Fiber.join(copied)).at(-1)?.result).toMatchObject({ code: "invalid_request" });
      // A one-word blank printed in the correction is a copy too.
      const blank = yield* ask({
        question: "A failed dead check puts the run in the ___ band.",
        blanks: [{ answers: ["bottom"] }],
        explanation: "Because the taught rule determines this answer in short steps.",
        reply: `The bottom band holds dead failures. ${"x".repeat(250)}`,
      });
      yield* TestClock.adjust("1 second");
      expect((yield* Fiber.join(blank)).at(-1)?.result).toMatchObject({ code: "invalid_request" });
      const newCase = yield* ask({ number: { answer: 0.4975, tolerance: 0.002 } });
      expect((yield* Fiber.join(newCase)).at(-1)?.result).toMatchObject({ questionCard: {} });
      // Saved this turn: the next card is a choice, not a check.
      saved = true;
      const afterSave = yield* ask({});
      expect((yield* Fiber.join(afterSave)).at(-1)?.result).toMatchObject({ questionCard: {} });
      // The save sits in the learner's run, not the nudge's (APP-145 review).
      activeRunId = nudge.runId;
      const afterNudge = yield* ask({});
      yield* TestClock.adjust("1 second");
      expect((yield* Fiber.join(afterNudge)).at(-1)?.result).toMatchObject({ questionCard: {} });
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          McpToolAccess.HandlersLayer.layer(QuizHandlers.layer),
          Layer.succeed(McpInvocationContext.McpInvocationContext, {
            environmentId: EnvironmentId.make("quiz-handler-environment"),
            requestNamespace: "quiz-handler-provider-session",
            thread: {
              threadId: ThreadId.make("quiz-handler-test"),
              providerSessionId: "quiz-handler-provider-session",
              providerInstanceId: ProviderInstanceId.make("codex"),
            },
            client: undefined,
            capabilities: new Set(["orchestration" as const]),
            issuedAt: 0,
          }),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: () => Effect.succeed({ ...shell, activeRunId }),
            getProjectThreadRecords: (_input, _fields, filter) =>
              Effect.succeed({
                ...projection,
                messages: activeRunId === learnerRunId ? [explained] : [explained, nudge],
                turnItems: saved && filter?.turnItemRunIds?.includes(learnerRunId) ? [save] : [],
              } as unknown as OrchestrationV2ThreadProjection),
            getTurnItem: ({ itemId }) =>
              Effect.succeed({ item: (itemId === "card-e" ? explainBack : null) as never }),
          }),
        ),
      ),
    );
  },
);

const pictureSpoilerTest = (tagged = false) => {
  const shell = {
    ...McpToolAccessTestkit.liveThreadShell(ThreadId.make("quiz-picture-test")),
    tags: ["lesson"],
  };
  const projection = McpToolAccessTestkit.idleThreadProjection(shell);
  const picture = {
    id: TurnItemId.make("picture"),
    threadId: shell.id,
    runId: shell.activeRunId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "completed",
    title: null,
    startedAt: null,
    completedAt: null,
    updatedAt: DateTime.makeUnsafe("2026-01-01T00:00:01Z"),
    type: "dynamic_tool",
    toolName: "html_render",
    input: {},
    output: {
      htmlRender: {
        attachmentId: "picture-00000000-0000-0000-0000-000000000000-html",
        title: "Weight split",
        height: 200,
      },
    },
  };
  const axisPicture = {
    ...picture,
    id: TurnItemId.make("axis-picture"),
    output: {
      htmlRender: {
        attachmentId: "axis-00000000-0000-0000-0000-000000000000-html",
        title: "Axis labels",
        height: 200,
      },
    },
  };
  const answeredPicture = {
    ...picture,
    id: TurnItemId.make("answered-picture"),
    output: {
      htmlRender: {
        ...picture.output.htmlRender,
        forCard: "card-before",
      },
    },
  };
  let turnItems: ReadonlyArray<unknown> = [picture, axisPicture];
  let priorText = "";
  const provide = () =>
    Layer.mergeAll(
      Layer.succeed(HtmlRender.HtmlRender, {
        prepare: () => Effect.die("unused"),
        publish: () => Effect.die("unused"),
        readPublished: (attachmentId: string) =>
          Effect.succeed(
            attachmentId.startsWith("axis-context-")
              ? "<p>slope = 1</p>"
              : attachmentId.startsWith("axis-")
                ? '<svg><line marker-end="url(#arrow)"/><text>1 2 3</text></svg>'
                : attachmentId.startsWith("image-")
                  ? '<img src="data:image/png;base64,AAAA" alt="">'
                  : attachmentId.startsWith("css-")
                    ? '<div style="background:url(data:image/png;base64,AAAA)"></div>'
                    : attachmentId.startsWith("tail-")
                      ? "<p>The junk tail: 100,000 tokens at logit 0.</p>"
                      : attachmentId.startsWith("tolerance-")
                        ? "<p>Board B: 0.24, fail.</p>"
                        : attachmentId.startsWith("constant-")
                          ? "<p>Pass mark: 0.5.</p>"
                          : attachmentId.startsWith("period-")
                            ? "<p>uses T = 1.</p>"
                            : attachmentId.startsWith("canvas-")
                              ? "<canvas></canvas><script>ctx.fillText('20 N', 0, 0)</script>"
                              : attachmentId.startsWith("script-")
                                ? "<script>document.body.textContent = 'draw';</script>"
                                : injectHtmlRenderBootstrap(
                                    "<p>The split is 20 N along the slope; friction f (down the slope).</p>",
                                  ),
          ),
        readPublishedText: (attachmentId: string) =>
          attachmentId.startsWith("script-answer-")
            ? Effect.succeed("The rendered force is 20 N along the slope.")
            : attachmentId.startsWith("script-clean-")
              ? Effect.succeed("The rendered force points along the slope.")
              : Effect.fail(new HtmlRender.HtmlRenderStoreError({ cause: "no rendered text" })),
        preview: () => Effect.die("unused"),
      } as never),
      McpToolAccess.HandlersLayer.layer(QuizHandlers.layer),
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("quiz-handler-environment"),
        requestNamespace: "quiz-handler-provider-session",
        thread: {
          threadId: shell.id,
          providerSessionId: "quiz-handler-provider-session",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(shell),
        // Like the store: only turnItemRunIds narrows turn items.
        getProjectThreadRecords: (_input, _fields, filter) =>
          Effect.succeed({
            ...projection,
            messages:
              priorText === ""
                ? projection.messages
                : [
                    {
                      id: "assistant-prior",
                      role: "assistant",
                      text: priorText,
                      createdAt: DateTime.makeUnsafe("2026-01-01T00:00:00Z"),
                    },
                    {
                      id: "user-prior",
                      role: "user",
                      text: "Continue.",
                      createdAt: DateTime.makeUnsafe("2026-01-01T00:00:00Z"),
                    },
                  ],
            turnItems:
              filter?.turnItemRunIds === undefined
                ? turnItems
                : turnItems.filter((item) =>
                    filter.turnItemRunIds!.includes((item as { runId: RunId }).runId),
                  ),
          } as unknown as OrchestrationV2ThreadProjection),
      }),
    );
  const card = {
    terms: [],
    reply:
      "The force split uses the ramp angle and separates the weight into components. " +
      "x".repeat(220),
    source: "",
    question: "What is the force along the slope?",
    number: { answer: 20, tolerance: 0, unit: "N" },
    explanation: "Because the taught rule determines this answer in short steps.",
  };
  return Effect.gen(function* () {
    const toolkit = yield* QuizToolkit;
    if (tagged) {
      turnItems = [answeredPicture];
      const spoiled = yield* toolkit
        .handle("question_card", {
          terms: card.terms,
          reply: card.reply,
          source: card.source,
          question: "Which way does friction point? ___",
          blanks: [{ answers: ["Down the slope"] }],
          explanation: "Because the taught rule determines this answer in short steps.",
        })
        .pipe(Stream.unwrap, Stream.runCollect);
      expect(spoiled.at(-1)?.result).toMatchObject({
        code: "invalid_request",
        message: expect.stringContaining("earlier picture shows"),
      });
      for (const unread of [
        { ...answeredPicture, status: "running", input: { forCard: "card-before" }, output: null },
        {
          ...answeredPicture,
          output: {
            htmlRender: { ...answeredPicture.output.htmlRender, attachmentId: "canvas-0-html" },
          },
        },
      ]) {
        for (const others of [[], [{ ...picture, status: "running", output: null }]]) {
          turnItems = others;
          const before = yield* toolkit
            .handle("question_card", card)
            .pipe(Stream.unwrap, Stream.runCollect);
          turnItems = [...others, unread];
          const after = yield* toolkit
            .handle("question_card", card)
            .pipe(Stream.unwrap, Stream.runCollect);
          expect(after.at(-1)?.result).toEqual(before.at(-1)?.result);
        }
      }
      return;
    }
    turnItems = [{ ...picture, input: { html: "<p>T = 2: 0.31</p>" } }];
    const differentQuantity = yield* toolkit
      .handle("question_card", {
        ...card,
        question: "What is the temperature?",
        number: { answer: 0.333, tolerance: 0.03 },
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(differentQuantity.at(-1)?.result).toHaveProperty("questionCard.picturesChecked", true);
    // A picture more precise than the key still shows it.
    turnItems = [{ ...picture, input: { html: "<p>ratio 20.09</p>" } }];
    const morePrecise = yield* toolkit
      .handle("question_card", {
        ...card,
        question: "What is the ratio?",
        number: { answer: 20.1, tolerance: 0.6 },
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(morePrecise.at(-1)?.result).toMatchObject({
      code: "invalid_request",
      message: expect.stringContaining('("20.09")'),
    });
    // A legend showing every option doesn't single out the answer; a label naming one does.
    for (const [html, refused] of [
      ["<p>FAIL</p><p>PASS</p><p>Pass, marked down</p>", false],
      ["<p>FAIL</p><p>PASS</p>", true],
      ["<p>FAIL</p>", true],
    ] as const) {
      turnItems = [{ ...picture, input: { html } }];
      const result = yield* toolkit
        .handle("quiz_card", {
          terms: card.terms,
          reply: card.reply,
          source: card.source,
          question: "What is the verdict for this board?",
          answer: "Fail",
          wrongOptions: [
            { option: "Pass", wrongIdea: "Ignores the failing check." },
            { option: "Pass, marked down", wrongIdea: "Treats the failure as a penalty." },
          ],
          explanation: "The board breaks a required condition.",
          level: "apply",
        })
        .pipe(Stream.unwrap, Stream.runCollect);
      expect(result.at(-1)?.result).toMatchObject(
        refused
          ? { code: "invalid_request", message: expect.stringContaining('("Fail")') }
          : { quizCard: { picturesChecked: true } },
      );
    }
    turnItems = [picture, axisPicture];
    const refused = yield* toolkit
      .handle("question_card", card)
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(refused.at(-1)?.result).toMatchObject({
      code: "invalid_request",
      message: expect.stringContaining("earlier picture shows"),
    });
    const clean = yield* toolkit
      .handle("question_card", { ...card, number: { ...card.number, answer: 30 } })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(clean.at(-1)?.result).toMatchObject({ questionCard: { picturesChecked: true } });
    // A negative answer once built an invalid /u regex and failed the call (APP-167, r15 phys).
    const negative = yield* toolkit
      .handle("question_card", { ...card, number: { ...card.number, answer: -4.9 } })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(negative.at(-1)?.result).toMatchObject({ questionCard: { picturesChecked: true } });
    const axisLabels = yield* toolkit
      .handle("question_card", {
        ...card,
        question: "How many 2 tokens are in the batch?",
        number: { answer: 4, tolerance: 0 },
        explanation: "Because the taught rule determines this answer in short steps.",
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(axisLabels.at(-1)?.result).toMatchObject({ questionCard: { picturesChecked: true } });
    // Walk r26 math: a given number in the question is not the card's answer.
    turnItems = [
      {
        ...picture,
        output: { htmlRender: { ...picture.output.htmlRender, attachmentId: "tail-0-html" } },
      },
    ];
    const result = yield* toolkit
      .handle("question_card", {
        ...card,
        question: "With 100,000 junk tokens at logit 0, what share do they get?",
        number: { answer: 0.5, tolerance: 0.01 },
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(result.at(-1)?.result).toMatchObject({ questionCard: { picturesChecked: true } });
    turnItems = [picture, axisPicture];
    // A one-digit answer shown only as an axis tick no longer holds the picture back.
    const shortAnswer = yield* toolkit
      .handle("question_card", {
        ...card,
        question: "How many forces act on the block?",
        number: { answer: 2, tolerance: 0 },
        explanation: "Because the taught rule determines this answer in short steps.",
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(shortAnswer.at(-1)?.result).toHaveProperty("questionCard");
    expect(shortAnswer.at(-1)?.result).toHaveProperty("questionCard.picturesChecked", true);
    turnItems = [
      {
        ...picture,
        output: {
          htmlRender: { ...picture.output.htmlRender, attachmentId: "axis-context-0-html" },
        },
      },
    ];
    const contextualTick = yield* toolkit
      .handle("question_card", {
        ...card,
        question: "What is the slope?",
        number: { answer: 1, tolerance: 0 },
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(contextualTick.at(-1)?.result).toHaveProperty("questionCard");
    expect(contextualTick.at(-1)?.result).not.toHaveProperty("questionCard.picturesChecked");
    turnItems = [
      {
        ...picture,
        output: { htmlRender: { ...picture.output.htmlRender, attachmentId: "tolerance-0-html" } },
      },
    ];
    const withinTolerance = yield* toolkit
      .handle("question_card", {
        ...card,
        question: "What is Q?",
        number: { answer: 0.2404, tolerance: 0.002 },
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(withinTolerance.at(-1)?.result).toMatchObject({
      code: "invalid_request",
      message: expect.stringContaining('("0.24")'),
    });
    priorText = "";
    turnItems = [
      {
        ...picture,
        output: { htmlRender: { ...picture.output.htmlRender, attachmentId: "period-0-html" } },
      },
    ];
    const endingPeriod = yield* toolkit
      .handle("question_card", {
        ...card,
        question: "What is the value uses T = 1.",
        number: { answer: 20, tolerance: 0 },
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(endingPeriod.at(-1)?.result).toHaveProperty("questionCard.picturesChecked", true);
    for (const [attachmentId, refused] of [
      ["script-answer-0-html", true],
      ["script-clean-0-html", false],
    ] as const) {
      turnItems = [
        {
          ...picture,
          output: { htmlRender: { ...picture.output.htmlRender, attachmentId } },
        },
      ];
      const result = yield* toolkit
        .handle("question_card", card)
        .pipe(Stream.unwrap, Stream.runCollect);
      expect(result.at(-1)?.result).toMatchObject(
        refused
          ? { code: "invalid_request", message: expect.stringContaining("earlier picture shows") }
          : { questionCard: { picturesChecked: true } },
      );
    }
    // Only this run's pictures are checked; an earlier run's picture is not re-read.
    turnItems = [{ ...picture, runId: RunId.make("run:earlier") }];
    const earlierRun = yield* toolkit
      .handle("question_card", card)
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(earlierRun.at(-1)?.result).toMatchObject({ questionCard: {} });
    turnItems = [answeredPicture];
    const owedResult = yield* toolkit
      .handle("question_card", card)
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(owedResult.at(-1)?.result).toMatchObject({
      code: "invalid_request",
      message: expect.stringContaining("earlier picture shows"),
    });
    // Pictures this check can't read leave the card unflagged, so clients keep them hidden.
    for (const unread of [
      { ...picture, status: "running", output: null },
      ...["canvas-0-html", "image-0-html", "css-0-html"].map((attachmentId) => ({
        ...picture,
        output: { htmlRender: { ...picture.output.htmlRender, attachmentId } },
      })),
    ]) {
      turnItems = [unread];
      const result = yield* toolkit
        .handle("question_card", card)
        .pipe(Stream.unwrap, Stream.runCollect);
      expect(result.at(-1)?.result).not.toHaveProperty("questionCard.picturesChecked");
      expect(result.at(-1)?.result).toHaveProperty("questionCard");
    }
  }).pipe(Effect.provide(provide()));
};

it.effect("refuses picture spoilers and flags a clean teaching picture", () =>
  pictureSpoilerTest(),
);

// Walk r17 cw2: a feedback picture drawn after the answer gave the next free-text card away.
it.effect.each([
  { status: "completed", input: {}, refused: true },
  // A render that failed never reached the learner, even when its HTML shows the answer.
  {
    status: "failed",
    input: { html: "<p>Regrade or re-run the failed check now.</p>" },
    refused: false,
  },
  // Walk r25 phys: a picture label showed a keyPoint's formula.
  { status: "completed", input: { html: "<p>Drop: a = h/(5T²)</p>" }, refused: true },
  // Storage kept only both ends of a long input; the published page is what the learner saw.
  {
    status: "completed",
    input: { html: "<p>Feedback</p>\n[200000 characters removed]\n<p>End</p>" },
    refused: true,
  },
] as const)(
  "checks free-text cards against pictures from every run since the answer ($status)",
  ({ status, input, refused }) => {
    const earlierRun = RunId.make("run:answer");
    const shell = {
      ...McpToolAccessTestkit.liveThreadShell(ThreadId.make("quiz-picture-earlier")),
      activeRunId: RunId.make("run:nudge"),
      tags: ["lesson"],
    };
    const projection = McpToolAccessTestkit.idleThreadProjection(shell);
    const messages = [
      { ...at(26, "user", "It passed.\n\n(card card-1)"), runId: earlierRun },
      {
        ...at(40, "user", "Ask a card."),
        runId: shell.activeRunId,
        createdBy: "agent",
        creationSource: "server",
      },
    ];
    const picture = {
      type: "dynamic_tool",
      id: TurnItemId.make("picture-earlier"),
      threadId: shell.id,
      runId: earlierRun,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status,
      title: null,
      startedAt: null,
      completedAt: null,
      updatedAt: DateTime.makeUnsafe("2026-01-01T00:00:01Z"),
      toolName: "html_render",
      input,
      output: { htmlRender: { attachmentId: "earlier-picture", title: "Feedback", height: 200 } },
    };
    const card = {
      terms: [],
      verdict: "Right: the check passed.",
      reply: "x".repeat(250),
      source: "",
      question: "Explain the result.",
      keyPoints: ["Regrade or re-run the failed check now.", "The drop gives a = h/(5T^2)."],
    };
    return Effect.gen(function* () {
      const toolkit = yield* QuizToolkit;
      const { keyPoints: _, ...withoutKeyPoints } = card;
      const unkeyed = yield* toolkit
        .handle("question_card", withoutKeyPoints)
        .pipe(Stream.unwrap, Stream.runCollect);
      expect(unkeyed.at(-1)?.result).toMatchObject({
        message: expect.stringMatching(/keyPoints/u),
      });
      const result = yield* toolkit
        .handle("question_card", card)
        .pipe(Stream.unwrap, Stream.runCollect);
      expect(result.at(-1)?.result).toMatchObject(
        refused
          ? { message: expect.stringMatching(/earlier picture shows its answer/u) }
          : {
              questionCard: {
                question: card.question,
                ...(status === "failed" ? { picturesChecked: true } : {}),
              },
            },
      );
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          McpToolAccess.HandlersLayer.layer(QuizHandlers.layer),
          Layer.succeed(McpInvocationContext.McpInvocationContext, {
            environmentId: EnvironmentId.make("quiz-picture-earlier-env"),
            requestNamespace: "quiz-picture-earlier",
            thread: {
              threadId: shell.id,
              providerSessionId: "session",
              providerInstanceId: ProviderInstanceId.make("codex"),
            },
            client: undefined,
            capabilities: new Set(["orchestration" as const]),
            issuedAt: 0,
          }),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getTurnItem: () => Effect.succeed({ item: null as never }),
            getThreadShell: () => Effect.succeed(shell),
            getProjectThreadRecords: (_input, _fields, filter) =>
              Effect.succeed({
                ...projection,
                messages,
                turnItems:
                  filter?.turnItemRunIds === undefined || filter.turnItemRunIds.includes(earlierRun)
                    ? [picture]
                    : [],
              } as never),
          }),
          Layer.succeed(HtmlRender.HtmlRender, {
            // A published page carries the bootstrap publish injects.
            readPublished: () =>
              Effect.succeed(
                injectHtmlRenderBootstrap("<p>Regrade or re-run the failed check now.</p>"),
              ),
          } as never),
        ),
      ),
    );
  },
);
it.effect(
  "a picture tagged for the answered card that shows the new card's answer refuses it",
  () => pictureSpoilerTest(true),
);

it.effect("a just-answered quiz card's explanation counts as shown text", () => {
  const shell = McpToolAccessTestkit.liveThreadShell(ThreadId.make("quiz-feedback-test"));
  const projection = McpToolAccessTestkit.idleThreadProjection(shell);
  let explanation = "The box is moving up the slope, so friction points down the slope.";
  let wrongIdea = "Confuses the direction of motion with the direction of friction.";
  const ask = (reply = "x".repeat(250)) =>
    Effect.gen(function* () {
      const toolkit = yield* QuizToolkit;
      return yield* toolkit
        .handle("question_card", {
          terms: [],
          reply,
          source: "",
          verdict: "Right.",
          question: "Which direction does friction point? ___",
          blanks: [{ answers: ["Down the slope"] }],
          explanation: "Friction acts against the sliding, which is up the slope.",
        })
        .pipe(Stream.unwrap, Stream.runCollect);
    }).pipe(Effect.forkChild);
  return Effect.gen(function* () {
    const copied = yield* ask();
    yield* TestClock.adjust("1 second");
    expect((yield* Fiber.join(copied)).at(-1)?.result).toMatchObject({
      code: "invalid_request",
      message: expect.stringContaining("answer is stated"),
    });
    explanation = "Friction opposes sliding.";
    wrongIdea = "Misses that the friction arrow points down the slope.";
    const wrongOptionFeedback = yield* ask();
    yield* TestClock.adjust("1 second");
    expect((yield* Fiber.join(wrongOptionFeedback)).at(-1)?.result).toMatchObject({
      code: "invalid_request",
      message: expect.stringContaining("answer is stated"),
    });
    wrongIdea = "x".repeat(300);
    const short = yield* ask("New case.");
    yield* TestClock.adjust("1 second");
    expect((yield* Fiber.join(short)).at(-1)?.result).toMatchObject({
      code: "invalid_request",
      message: expect.stringContaining("The learner sees only"),
    });
    const clean = yield* ask();
    expect((yield* Fiber.join(clean)).at(-1)?.result).toHaveProperty("questionCard");
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        McpToolAccess.HandlersLayer.layer(QuizHandlers.layer),
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId: EnvironmentId.make("quiz-handler-environment"),
          requestNamespace: "quiz-handler-provider-session",
          thread: {
            threadId: shell.id,
            providerSessionId: "quiz-handler-provider-session",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
          client: undefined,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: () => Effect.succeed(shell),
          getProjectThreadRecords: () =>
            Effect.succeed({
              ...projection,
              messages: [at(26, "user", 'Quiz answer: "Down", right.\n\n(card card-2)')],
            } as unknown as OrchestrationV2ThreadProjection),
          getTurnItem: () =>
            Effect.succeed({
              item: {
                type: "dynamic_tool",
                toolName: "quiz_card",
                status: "completed",
                input: {},
                output: {
                  quizCard: {
                    question: "Which direction?",
                    answer: "Down",
                    explanation,
                    level: "apply",
                    wrongOptions: [
                      { option: "Up", wrongIdea },
                      { option: "Into the ramp", wrongIdea: "Confuses the two axes." },
                    ],
                  },
                },
              } as never,
            }),
        }),
      ),
    ),
  );
});

it.effect("an answered number card's explanation stands in for the why", () => {
  const shell = McpToolAccessTestkit.liveThreadShell(ThreadId.make("number-feedback-test"));
  const projection = McpToolAccessTestkit.idleThreadProjection(shell);
  let answerText = 'Number answer: "2 N", right.';
  let explanation: string | undefined = "Friction points down the slope, so 5 - 3 = 2 N.";
  const ask = (question: string, extra: object) =>
    Effect.gen(function* () {
      const toolkit = yield* QuizToolkit;
      return yield* toolkit
        .handle("question_card", {
          terms: [],
          reply: `A new block now sits on a steeper ramp. ${"x".repeat(250)}`,
          source: "",
          question,
          explanation: "Because the taught rule gives it in short steps.",
          ...extra,
        })
        .pipe(Stream.unwrap, Stream.runCollect);
    }).pipe(Effect.forkChild);
  const result = <E>(fiber: Fiber.Fiber<ReadonlyArray<{ readonly result: unknown }>, E>) =>
    Effect.gen(function* () {
      yield* TestClock.adjust("1 second");
      return (yield* Fiber.join(fiber)).at(-1)?.result;
    });
  return Effect.gen(function* () {
    // No verdict needed: the card already shows the why.
    expect(
      yield* result(yield* ask("How many newtons now?", { number: { answer: 7, tolerance: 0 } })),
    ).toHaveProperty("questionCard");
    expect(
      yield* result(
        yield* ask("Which way does friction point? ___", {
          blanks: [{ answers: ["down the slope"] }],
        }),
      ),
    ).toMatchObject({
      code: "invalid_request",
      message: expect.stringContaining("answer is stated"),
    });
    // "I don't know" on an explained card needs no worked answer before a new card.
    answerText = "Number answer: I don't know.";
    expect(
      yield* result(yield* ask("How many newtons now?", { number: { answer: 7, tolerance: 0 } })),
    ).toHaveProperty("questionCard");
    // A card from before explanations still needs a visible why.
    answerText = "I don't know.";
    explanation = undefined;
    expect(
      yield* result(yield* ask("How many newtons now?", { number: { answer: 7, tolerance: 0 } })),
    ).toMatchObject({
      code: "invalid_request",
      message: expect.stringContaining("answered a card"),
    });
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        McpToolAccess.HandlersLayer.layer(QuizHandlers.layer),
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId: EnvironmentId.make("quiz-handler-environment"),
          requestNamespace: "quiz-handler-provider-session",
          thread: {
            threadId: shell.id,
            providerSessionId: "quiz-handler-provider-session",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
          client: undefined,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: () => Effect.succeed(shell),
          getProjectThreadRecords: () =>
            Effect.succeed({
              ...projection,
              messages: [at(26, "user", `${answerText}\n\n(card card-2)`)],
            } as unknown as OrchestrationV2ThreadProjection),
          getTurnItem: () =>
            Effect.succeed({
              item: {
                type: "dynamic_tool",
                toolName: "question_card",
                status: "completed",
                input: {},
                output: {
                  questionCard: {
                    question: "How many newtons?",
                    number: { answer: 2, tolerance: 0, unit: "N" },
                    ...(explanation === undefined ? {} : { explanation }),
                  },
                },
              } as never,
            }),
        }),
      ),
    ),
  );
});

const lessonContext = (threadId: ThreadId) =>
  Layer.succeed(McpInvocationContext.McpInvocationContext, {
    environmentId: EnvironmentId.make("quiz-handler-environment"),
    requestNamespace: "quiz-handler-provider-session",
    thread: {
      threadId,
      providerSessionId: "quiz-handler-provider-session",
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
    },
    client: undefined,
    capabilities: new Set(["orchestration" as const]),
    issuedAt: 0,
  });

it.effect.each([
  { older: false, refused: true },
  { older: true, refused: false },
])(
  "refuses an explain-back whose points sit in the last few messages (r21 forces, older $older)",
  ({ older, refused }) => {
    const shell = McpToolAccessTestkit.liveThreadShell(ThreadId.make("explain-back-copy-test"));
    const correction =
      "Almost all of that holds, but one claim is wrong, so I can't save it yet: $F_N$ matches the part of the weight pressing **into** the ramp, $mg\\cos\\theta$, not the along-the-slope part.";
    const lead =
      "Here's why it has to be the into-surface part. $F_N$ is the ramp pushing back against the block pressing into it. The block neither sinks into the ramp nor lifts off it, so the ramp pushes back exactly as hard as the block presses in. The along-the-slope part doesn't press on the ramp at all; it drags the block downhill.";
    const messages = [
      at(10, "assistant", correction),
      at(12, "assistant", lead, "card-13:reply"),
      ...(older
        ? [
            at(14, "assistant", "Now a short break from ramps."),
            at(15, "assistant", "Think of a book resting on a table."),
            at(16, "assistant", "The table holds it up."),
          ]
        : []),
      at(20, "user", 'Number answer: "42.4 N", right.\n\n(card card-13)'),
    ];
    return Effect.gen(function* () {
      const toolkit = yield* QuizToolkit;
      const result = yield* toolkit
        .handle("question_card", {
          terms: [],
          verdict: "Right: 42.4 N.",
          reply: "Now say it in your own words.",
          source: "",
          purpose: "explain-back",
          question: "Why does the ramp push back with exactly that much force?",
          keyPoints: [
            "F_N is mg cos θ, the part of the weight pressing into the ramp",
            "the block doesn't sink into or lift off the ramp, so the ramp pushes back exactly as hard as the block presses in",
          ],
        })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.forkChild({ startImmediately: true }));
      yield* TestClock.adjust("1 second");
      const last = (yield* Fiber.join(result)).at(-1)?.result;
      if (refused)
        expect(last).toMatchObject({
          code: "invalid_request",
          message: expect.stringMatching(/in the last few messages above it/u),
        });
      else expect(last).toHaveProperty("questionCard");
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          McpToolAccess.HandlersLayer.layer(QuizHandlers.layer),
          lessonContext(shell.id),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: () => Effect.succeed(shell),
            getTurnItem: () => Effect.succeed({ item: null as never }),
            getProjectThreadRecords: () =>
              Effect.succeed({
                ...McpToolAccessTestkit.idleThreadProjection(shell),
                messages,
              } as unknown as OrchestrationV2ThreadProjection),
          }),
        ),
      ),
    );
  },
);

it.effect("card_regrade fixes only an answered card, and right only a wrong grade", () => {
  let tags: ReadonlyArray<string> = ["lesson"];
  const base = McpToolAccessTestkit.liveThreadShell(ThreadId.make("card-regrade-test"));
  const projection = McpToolAccessTestkit.idleThreadProjection(base);
  const card = (id: string, toolName: string, output: object, status = "completed") => ({
    id: TurnItemId.make(id),
    threadId: base.id,
    runId: base.activeRunId,
    status,
    updatedAt: DateTime.makeUnsafe("2026-01-01T00:00:01Z"),
    type: "dynamic_tool",
    toolName,
    input: {},
    output,
  });
  const quiz = {
    quizCard: {
      question: "Which net joins the tie?",
      answer: "tie_joins",
      explanation: "Because the tie joins them.",
      level: "apply",
      wrongOptions: [
        { option: "GND", wrongIdea: "Misreads the net." },
        { option: "VCC", wrongIdea: "Misreads the rail." },
      ],
    },
  };
  const number = {
    questionCard: {
      question: "How many nets?",
      number: { answer: 2, tolerance: 0 },
      explanation: "Because two nets join.",
    },
  };
  const blanks = {
    questionCard: {
      question: "Net ___ joins ___.",
      blanks: [{ answers: ["tie_joins"] }, { answers: ["GND"] }],
      explanation: "Because the tie joins them.",
    },
  };
  const turnItems = [
    card("card-q", "quiz_card", quiz),
    card("provider:native-item:toolu_n", "mcp__t3-code__question_card", number),
    card("card-u", "quiz_card", quiz),
    card("card-v", "quiz_card", quiz),
    card("regrade-v", "card_regrade", { regradedCard: { cardItemId: "card-v", outcome: "void" } }),
    card("card-b", "question_card", blanks),
    { ...card("picture", "html_render", {}), type: "dynamic_tool" },
    { ...card("ask", "ask", {}), type: "user_input_request" },
  ];
  const messages = [
    at(10, "user", 'Quiz answer: "tie_joins", right. My thinking: GND, wrong.\n\n(card card-q)'),
    at(12, "user", 'Number answer: "3", wrong.\n\n(card provider:native-item:toolu_n)'),
    at(14, "user", 'Quiz answer: "GND", wrong.\n\n(card card-v)'),
    at(16, "user", 'Blanks answer: 1. "tie", wrong; 2. "VCC", wrong.\n\n(card card-b)'),
    // Tagged, so only the card-only filter can refuse the picture.
    at(18, "user", "I drew it.\n\n(card picture)"),
  ];
  const regrade = (cardId: string, outcome: "right" | "void") =>
    Effect.gen(function* () {
      const toolkit = yield* QuizToolkit;
      return (yield* toolkit
        .handle("card_regrade", { cardId, outcome })
        .pipe(Stream.unwrap, Stream.runCollect)).at(-1)?.result;
    });
  return Effect.gen(function* () {
    expect(yield* regrade("card-u", "void")).toMatchObject({
      code: "invalid_request",
      message: expect.stringMatching(/hasn't answered/u),
    });
    expect(yield* regrade("card-q", "right")).toMatchObject({
      code: "invalid_request",
      message: expect.stringMatching(/isn't graded wrong/u),
    });
    expect(yield* regrade("card-q", "void")).toMatchObject({
      regradedCard: { cardItemId: "card-q", outcome: "void" },
    });
    expect(yield* regrade("toolu_n", "void")).toMatchObject({
      regradedCard: { cardItemId: "provider:native-item:toolu_n", outcome: "void" },
    });
    expect(yield* regrade("toolu_n", "right")).toMatchObject({
      regradedCard: { cardItemId: "provider:native-item:toolu_n", outcome: "right" },
      message: expect.stringContaining("The card now shows Right."),
    });
    expect(yield* regrade("card-v", "right")).toMatchObject({
      code: "invalid_request",
      message: "That card is already withdrawn.",
    });
    expect(yield* regrade("card-b", "right")).toMatchObject({
      code: "invalid_request",
      message: expect.stringMatching(/^More than one blank is graded wrong/u),
    });
    expect(yield* regrade("picture", "void")).toMatchObject({
      code: "invalid_request",
      message: expect.stringMatching(/^No card with that id/u),
    });
    tags = [];
    expect(yield* regrade("card-q", "void")).toMatchObject({
      code: "invalid_request",
      message: expect.stringMatching(/only available in lesson/u),
    });
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        McpToolAccess.HandlersLayer.layer(QuizHandlers.layer),
        lessonContext(base.id),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: () => Effect.succeed({ ...base, tags }),
          // Like the store: turn items narrowed by type and status.
          getProjectThreadRecords: (_input, _fields, filter) =>
            Effect.succeed({
              ...projection,
              messages,
              turnItems: turnItems.filter(
                (item) =>
                  (filter?.turnItemTypes === undefined ||
                    (filter.turnItemTypes as ReadonlyArray<string>).includes(item.type)) &&
                  (filter?.turnItemStatuses === undefined ||
                    (filter.turnItemStatuses as ReadonlyArray<string>).includes(item.status)),
              ),
            } as unknown as OrchestrationV2ThreadProjection),
        }),
      ),
    ),
  );
});

it.effect("refuses a card verdict that says the saved pset reference is still loading", () => {
  const threadId = ThreadId.make("quiz-reference-test");
  const shell = { ...McpToolAccessTestkit.liveThreadShell(threadId), tags: ["lesson"] };
  const course = {
    id: "quiz-reference-course",
    kind: "ours",
    title: "Course",
    lessonThreadId: threadId,
    createdAt: "2026-01-01T00:00:00Z",
    units: [{ title: "First", hasText: true, prepared: { plan: false, quiz: false } }],
    prepThreadIds: [],
    position: { unit: 1, pset: 1 },
    problemSets: [
      {
        title: "Pset 1",
        hasSolution: false,
        references: [{ label: "Published", url: "https://example.com" }],
      },
    ],
  } satisfies Course;
  return Effect.gen(function* () {
    const toolkit = yield* QuizToolkit;
    const send = (verdict: string) =>
      toolkit
        .handle("question_card", {
          terms: [],
          verdict,
          reply: "x".repeat(250),
          source: "",
          question: "What is v at t = 2 s?",
          number: { answer: 4, tolerance: 0 },
          explanation: "Differentiate x(t), then put in t = 2 s.",
        })
        .pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((result) => result.at(-1)?.result),
        );
    expect(
      yield* send("Not yet: the sign of b is flipped. Reference still loading."),
    ).toMatchObject({
      code: "invalid_request",
      message: expect.stringMatching(
        /^The lesson is on problem set 1, whose published reference is saved now/u,
      ),
    });
    // Walk r25 phys: graded "against my own working" with no cite line.
    const ownWorking = "Not yet: the sign of b is flipped. I'm grading against my own working.";
    expect(yield* send(ownWorking)).toMatchObject({
      code: "invalid_request",
      message: expect.stringMatching(/^Problem set 1's published references are saved now/u),
    });
    expect(
      yield* QuizHandlers.referenceStillLoadingProblem(`${ownWorking} Checked against Published.`),
    ).toBeUndefined();
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        McpToolAccess.HandlersLayer.layer(QuizHandlers.layer),
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId: EnvironmentId.make("quiz-reference-environment"),
          requestNamespace: "quiz-reference-session",
          thread: {
            threadId,
            providerSessionId: "quiz-reference-session",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
          client: undefined,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
        } satisfies McpInvocationContext.McpInvocationScope),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: () => Effect.succeed(shell),
        }),
        Layer.mock(CourseService.CourseService)({ get: () => Effect.succeed(course) }),
      ),
    ),
  );
});

it.effect("a lesson with no plan gets one before any card but its opening check", () => {
  const threadId = ThreadId.make("quiz-plan-test");
  let course: Course | undefined;
  const shell = { ...McpToolAccessTestkit.liveThreadShell(threadId), tags: ["lesson"] };
  return Effect.gen(function* () {
    const toolkit = yield* QuizToolkit;
    const send = (purpose?: "opening-check") =>
      toolkit
        .handle("question_card", {
          terms: [],
          reply: "A short framing sentence.",
          source: "",
          question: "What do you picture when someone says a robot 'knows where it is'?",
          ...(purpose === undefined ? { keyPoints: ["It has a reference point."] } : { purpose }),
        })
        .pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((result) => result.at(-1)?.result),
        );
    expect(yield* send()).toMatchObject({
      code: "invalid_request",
      message: QuizHandlers.LESSON_PLAN_MISSING,
    });
    expect(yield* send("opening-check")).not.toMatchObject({
      message: QuizHandlers.LESSON_PLAN_MISSING,
    });
    // APP-220: a plan from before sections listed their needs is re-made once.
    course = {
      id: "plan",
      kind: "ours",
      title: "Robotics",
      lessonThreadId: threadId,
      createdAt: "2026-01-01T00:00:00Z",
      units: [
        {
          title: "Frames",
          section: "Basics",
          hasText: false,
          prepared: { plan: false, quiz: false },
        },
      ],
      prepThreadIds: [],
    };
    expect(yield* send()).toMatchObject({ message: QuizHandlers.LESSON_PLAN_NEEDS });
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        McpToolAccess.HandlersLayer.layer(QuizHandlers.layer),
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId: EnvironmentId.make("quiz-plan-environment"),
          requestNamespace: "quiz-plan-session",
          thread: {
            threadId,
            providerSessionId: "quiz-plan-session",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
          client: undefined,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
        } satisfies McpInvocationContext.McpInvocationScope),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: () => Effect.succeed(shell),
          getProjectThreadRecords: () => Effect.succeed({ messages: [], turnItems: [] } as never),
        }),
        Layer.mock(CourseService.CourseService)({
          get: () =>
            course === undefined
              ? Effect.fail(new CourseError({ message: "No course is linked to this lesson." }))
              : Effect.succeed(course),
        }),
      ),
    ),
  );
});
