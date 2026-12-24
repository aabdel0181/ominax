import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";
import * as TestClock from "effect/testing/TestClock";
import { EXPLAIN_BACK_VERDICT_REQUIRED } from "@t3tools/shared/quizCard";

import * as KnowledgeMap from "../../../knowledgeMap.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as KnowledgeHandlers from "./handlers.ts";
import { KnowledgeToolkit } from "./tools.ts";

const threadId = ThreadId.make("knowledge-handler-test");

const card = (id: string, ordinal: number, purpose?: "explain-back") => ({
  id,
  ordinal,
  type: "dynamic_tool",
  toolName: "question_card",
  status: "completed",
  input: { question: "Q", ...(purpose === undefined ? {} : { purpose }) },
  output: { questionCard: { question: "Q" } },
});
const answer = (id: string) => ({
  id: `answer-${id}`,
  role: "user",
  text: `Mine.\n\n(card ${id})`,
  createdAt: DateTime.makeUnsafe("2026-01-01T00:00:02Z"),
});

const explainBackAnswer = (id: string) => ({
  ...answer(id),
  text: `The learner's explanation.\n\n(card ${id})`,
});

const visibleTutorMessage = (text: string) => ({
  id: "visible-verdict",
  role: "assistant",
  text,
  createdAt: DateTime.makeUnsafe("2026-01-01T00:00:03Z"),
});
const sentTutorItem = (ordinal: number) => ({
  id: `sent-${ordinal}`,
  ordinal,
  type: "dynamic_tool",
  toolName: "mcp__t3-code__send_to_user",
  status: "completed",
  startedAt: DateTime.makeUnsafe("2026-01-01T00:00:03Z"),
  updatedAt: DateTime.makeUnsafe("2026-01-01T00:00:03Z"),
  input: { message: "Your explanation is missing the sign change." },
  output: { structuredContent: { sentMessage: "Your explanation is missing the sign change." } },
});

const said = (ordinal: number, text: string) => ({
  id: `said-${ordinal}`,
  ordinal,
  type: "assistant_message",
  messageId: `said-${ordinal}`,
  text,
});
const ran = (ordinal: number, input: string) => ({
  id: `ran-${ordinal}`,
  ordinal,
  type: "command_execution",
  input,
});

const markDone = (
  turnItems: ReadonlyArray<{ readonly type: string; readonly ordinal: number }>,
  messages: ReadonlyArray<Record<string, unknown>>,
  claims: ReadonlyArray<{ claim: string; holds: boolean; source?: string }> = [
    { claim: "T divides the logits", holds: true },
  ],
) => {
  const shell = McpToolAccessTestkit.liveThreadShell(threadId);
  const projection = McpToolAccessTestkit.idleThreadProjection(shell);
  return Effect.gen(function* () {
    const toolkit = yield* KnowledgeToolkit;
    return yield* toolkit
      .handle("knowledge_map_mark_done", {
        topic: "Temperature",
        explanation: "T divides the logits.",
        claims,
      })
      .pipe(Stream.unwrap, Stream.runCollect);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        McpToolAccess.HandlersLayer.layer(KnowledgeHandlers.layer),
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId: EnvironmentId.make("knowledge-handler-environment"),
          requestNamespace: "knowledge-handler-provider-session",
          thread: {
            threadId,
            providerSessionId: "knowledge-handler-provider-session",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
          client: undefined,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: () => Effect.succeed(shell),
          // Applies the type filter, as the real read does.
          getProjectThreadRecords: (_input, _fields, filter) =>
            Effect.succeed({
              ...projection,
              messages,
              turnItems: turnItems.filter((item) =>
                (filter?.turnItemTypes ?? []).some((type) => type === item.type),
              ),
            } as unknown as OrchestrationV2ThreadProjection),
        }),
        Layer.mock(KnowledgeMap.KnowledgeMap)({
          markDone: (input) => Effect.succeed({ ...input, buildsOn: [], doneAt: "2026-11-16" }),
        }),
      ),
    ),
  );
};

it.effect("refuses saving an explain-back retest that only restates the correction", () =>
  Effect.gen(function* () {
    const retest = yield* Effect.flip(
      markDone(
        [card("eb1", 1, "explain-back"), card("eb2", 2, "explain-back")],
        [
          answer("eb1"),
          answer("eb2"),
          visibleTutorMessage("That is close; here is the correction."),
        ],
      ),
    );
    expect(retest).toMatchObject({
      code: "invalid_request",
      message: expect.stringMatching(/new case/u),
    });

    const afterNewCase = yield* markDone(
      [card("eb1", 1, "explain-back"), card("case", 2), card("eb2", 3, "explain-back")],
      [answer("eb1"), answer("case"), answer("eb2"), visibleTutorMessage("That is the verdict.")],
    );
    expect(afterNewCase.at(-1)?.result).toMatchObject({ saved: "Temperature" });
  }),
);

it.effect("refuses a claim the lesson hedged until its source is read after the hedge", () =>
  Effect.gen(function* () {
    const claim = "A failed required check caps the reward just under the pass mark";
    const lesson = [
      ran(1, "cd ~/cw/circuit-world && grep -n 'def compose' -A90 cw/verify/core.py"),
      said(
        2,
        "Suppose a task's pass mark is 0.8 (hypothetical; I haven't checked MCU-1's real one).",
      ),
      card("eb1", 3, "explain-back"),
    ];
    const save = (items: typeof lesson, source: string) =>
      markDone(
        items,
        [answer("eb1"), visibleTutorMessage("Your explanation is missing the checked pass mark.")],
        [{ claim, holds: true, source }],
      );

    expect(yield* Effect.flip(save(lesson, "cw/verify/core.py:163-208"))).toMatchObject({
      code: "invalid_request",
      message: expect.stringMatching(/hedged: "Suppose a task's pass mark/u),
    });
    expect(yield* Effect.flip(save(lesson, "cw/verify/bank/compose.py"))).toMatchObject({
      message: expect.stringMatching(/never read/u),
    });
    const checked = [
      ...lesson,
      ran(4, "sed -n 1,80p ~/cw/circuit-world/cw/verify/bank/compose.py"),
    ];
    expect((yield* save(checked, "./cw/verify/bank/compose.py#L5")).at(-1)?.result).toMatchObject({
      saved: "Temperature",
    });
    // Telling the learner what they missed is not the lesson hedging.
    const verdict = [said(1, "Close, but you didn't check the pass mark on the failed check.")];
    expect(
      (yield* markDone(
        [...verdict, card("eb1", 2, "explain-back")],
        [answer("eb1"), visibleTutorMessage("Close, but you did not check the pass mark.")],
        [{ claim, holds: true }],
      )).at(-1)?.result,
    ).toMatchObject({ saved: "Temperature" });
  }),
);

it.effect("matches a cited source with a note after it, or read after a cd", () =>
  Effect.gen(function* () {
    const lesson = [
      {
        id: "read-1",
        ordinal: 1,
        type: "dynamic_tool",
        toolName: "Read",
        status: "completed",
        input: { file_path: "/home/user/cw2-clone/STATE.md" },
      },
      ran(2, "cd ~/cw/circuit-world && git log --oneline -3 && cat README.md | head -120"),
      card("eb1", 3, "explain-back"),
    ];
    const save = (
      source: string,
      items: ReadonlyArray<{ type: string; ordinal: number }> = lesson,
    ) =>
      markDone(
        items,
        [answer("eb1"), visibleTutorMessage("That holds.")],
        [{ claim: "A run is stopped at 5 hours", holds: true, source }],
      );

    for (const source of [
      "cw2-clone/STATE.md (D21: 18000 s, killed at 5 h counts as a fail)",
      "~/cw/circuit-world/README.md",
    ])
      expect((yield* save(source)).at(-1)?.result).toMatchObject({ saved: "Temperature" });
    const elsewhere = [
      ran(1, "cd ~/cw/circuit-world && cat ../other/README.md"),
      card("eb1", 2, "explain-back"),
    ];
    for (const [source, items] of [
      ["~/cw/other/README.md", lesson],
      ["~/cw/circuit-world/README.md", elsewhere],
    ] as const)
      expect(yield* Effect.flip(save(source, items))).toMatchObject({
        message: expect.stringMatching(/never read/u),
      });
  }),
);

it.effect("refuses an explain-back save until a verdict is visible", () =>
  Effect.gen(function* () {
    const refusal = yield* Effect.exit(
      markDone([card("eb1", 1, "explain-back")], [explainBackAnswer("eb1")]),
    ).pipe(Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust("1 second");
    const refused = yield* Fiber.join(refusal);
    expect(Exit.isFailure(refused) && refused.cause).toBeTruthy();
    if (Exit.isFailure(refused))
      expect(String(refused.cause)).toContain(EXPLAIN_BACK_VERDICT_REQUIRED);

    expect(
      (yield* markDone(
        [card("eb1", 1, "explain-back"), sentTutorItem(2)],
        [explainBackAnswer("eb1")],
      )).at(-1)?.result,
    ).toMatchObject({ saved: "Temperature" });
    expect(
      (yield* markDone(
        [card("eb1", 1, "explain-back")],
        [
          explainBackAnswer("eb1"),
          visibleTutorMessage("Your explanation is missing the sign change."),
        ],
      )).at(-1)?.result,
    ).toMatchObject({ saved: "Temperature" });
  }),
);

it.effect("refuses an explain-back save that copies the tutor text above it", () =>
  Effect.gen(function* () {
    const correction =
      "A still block's friction is exactly as big as it needs to be to cancel the downhill part, and no bigger.";
    const refusal = yield* Effect.exit(
      markDone(
        [card("eb1", 1, "explain-back")],
        [
          {
            ...visibleTutorMessage(correction),
            id: "correction",
            createdAt: DateTime.makeUnsafe("2026-01-01T00:00:01Z"),
          },
          { ...explainBackAnswer("eb1"), text: `${correction}\n\n(card eb1)` },
          visibleTutorMessage("That holds."),
        ],
      ),
    ).pipe(Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust("1 second");
    const refused = yield* Fiber.join(refusal);
    expect(Exit.isFailure(refused) && String(refused.cause)).toContain("word for word");
  }),
);

it.effect("saves without a verdict when the last answer wasn't an explain-back", () =>
  Effect.gen(function* () {
    expect((yield* markDone([card("card-1", 1)], [answer("card-1")])).at(-1)?.result).toMatchObject(
      { saved: "Temperature" },
    );
  }),
);
