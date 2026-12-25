import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import {
  CheckpointScopeId,
  CommandId,
  MessageId,
  NodeId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import {
  type OrchestrationV2AppThread,
  type OrchestrationV2CheckpointScope,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2Run,
  type OrchestrationV2SideChat,
  type OrchestrationV2RunAttempt,
  type OrchestrationV2Subagent,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as ServerSettings from "../serverSettings.ts";
import * as CourseService from "../course/CourseService.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as CheckpointService from "./CheckpointService.ts";
import * as DelegateLaunches from "./DelegateLaunches.ts";
import * as EventSink from "./EventSink.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderEventIngestor from "./ProviderEventIngestor.ts";
import * as McpAppModelContext from "../mcpApps/McpAppModelContext.ts";
import * as PreviewAgentActivity from "../preview/PreviewAgentActivity.ts";
import * as RunExecutionService from "./RunExecutionService.ts";
import * as ThreadCommandExecutor from "./ThreadCommandExecutor.ts";
import * as ThreadViewers from "./ThreadViewers.ts";
import * as TurnItemPositionStore from "./TurnItemPositionStore.ts";

const driver = ProviderDriverKind.make("codex");
const rootAppThread = (id: ThreadId) =>
  ({
    id,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
  }) as OrchestrationV2AppThread;

interface BackgroundScenarioIds {
  readonly threadId: ThreadId;
  readonly childThreadId: ThreadId;
  readonly runId: RunId;
  readonly attemptId: RunAttemptId;
  readonly providerThreadId: ProviderThreadId;
  readonly rootProviderTurnId: ProviderTurnId;
  readonly rootNodeId: NodeId;
  readonly itemId: TurnItemId;
  readonly childItemId: TurnItemId;
  readonly subagentNodeId: NodeId;
}

function backgroundScenarioIds(key: string): BackgroundScenarioIds {
  return {
    threadId: ThreadId.make(`thread:${key}`),
    childThreadId: ThreadId.make(`thread:${key}:child`),
    runId: RunId.make(`run:${key}`),
    attemptId: RunAttemptId.make(`attempt:${key}`),
    providerThreadId: ProviderThreadId.make(`provider-thread:${key}`),
    rootProviderTurnId: ProviderTurnId.make(`provider-turn:${key}`),
    rootNodeId: NodeId.make(`node:${key}`),
    itemId: TurnItemId.make(`turn-item:${key}`),
    childItemId: TurnItemId.make(`turn-item:${key}:child`),
    subagentNodeId: NodeId.make(`node:${key}:subagent`),
  };
}

function childThreadCreatedEvent(ids: BackgroundScenarioIds): ProviderAdapter.ProviderAdapterEvent {
  return {
    type: "app_thread.created",
    driver,
    appThread: {
      id: ids.childThreadId,
      lineage: {
        parentThreadId: ids.threadId,
        relationshipToParent: "subagent",
        rootThreadId: ids.threadId,
      },
    },
  } as ProviderAdapter.ProviderAdapterEvent;
}

function makeRunOwnedSubagentFixture(input: {
  readonly ids: BackgroundScenarioIds;
  readonly providerInstanceId: ProviderInstanceId;
  readonly childThreadId: ThreadId;
  readonly driver: typeof driver;
  readonly status: "running" | "interrupted";
}): OrchestrationV2Subagent {
  const now = DateTime.makeUnsafe("2026-07-21T12:00:00.000Z");
  return {
    id: input.ids.subagentNodeId,
    threadId: input.ids.threadId,
    runId: input.ids.runId,
    parentNodeId: input.ids.rootNodeId,
    origin: "provider_native",
    createdBy: "agent",
    driver: input.driver,
    providerInstanceId: input.providerInstanceId,
    providerThreadId: null,
    childThreadId: input.childThreadId,
    nativeTaskRef: {
      driver: input.driver,
      nativeId: `task:${input.ids.subagentNodeId}`,
      strength: "strong",
    },
    prompt: "hold",
    title: "Live-test subagent hold",
    model: null,
    status: input.status,
    result: null,
    startedAt: now,
    completedAt: null,
    updatedAt: now,
  };
}

function makeLinkedChildTurnItemFixture(input: {
  readonly ids: BackgroundScenarioIds;
  readonly driver: typeof driver;
  readonly type: "command_execution" | "reasoning";
}): OrchestrationV2TurnItem {
  const now = DateTime.makeUnsafe("2026-07-21T12:00:00.000Z");
  const base = {
    id: input.ids.childItemId,
    threadId: input.ids.childThreadId,
    runId: null,
    nodeId: NodeId.make(`${input.ids.subagentNodeId}:child-root`),
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "running" as const,
    title: "Working",
    startedAt: now,
    completedAt: null,
    updatedAt: now,
  };
  if (input.type === "reasoning") {
    return {
      ...base,
      type: "reasoning",
      text: "partial progress",
      streaming: true,
    };
  }
  return {
    ...base,
    type: "command_execution",
    input: "sleep 300",
  };
}

function rootTerminalEvent(
  ids: BackgroundScenarioIds,
  status: "completed" | "interrupted",
): ProviderAdapter.ProviderAdapterEvent {
  return {
    type: "turn.terminal",
    driver,
    providerThreadId: ids.providerThreadId,
    providerTurnId: ids.rootProviderTurnId,
    runOrdinal: 1,
    threadDisposition: "reusable",
    status,
    failure: null,
  };
}

function linkedSubagentEvent(
  ids: BackgroundScenarioIds,
  status: "running" | "completed",
): ProviderAdapter.ProviderAdapterEvent {
  return {
    type: "subagent.updated",
    driver,
    subagent: {
      ...makeRunOwnedSubagentFixture({
        ids,
        providerInstanceId: ProviderInstanceId.make("codex"),
        childThreadId: ids.childThreadId,
        driver,
        status: "running",
      }),
      status,
    },
  };
}

function runBackgroundItemScenario(
  key: string,
  makeEvents: (ids: BackgroundScenarioIds) => ReadonlyArray<ProviderAdapter.ProviderAdapterEvent>,
  options: {
    readonly onIngest?: (event: ProviderAdapter.ProviderAdapterEvent) => Effect.Effect<void>;
    readonly onFinalized?: (
      events: ReadonlyArray<OrchestrationV2DomainEvent>,
    ) => Effect.Effect<void>;
    readonly onBaseline?: Effect.Effect<void>;
    readonly lesson?: boolean;
    readonly sideChat?: boolean;
    readonly appThreadTitle?: string;
    readonly prepThread?: boolean;
  },
) {
  return Effect.gen(function* () {
    const ids = backgroundScenarioIds(key);
    const providerInstanceId = ProviderInstanceId.make("codex");
    const ingestionDone = yield* Deferred.make<void>();
    const layerTest = RunExecutionService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          McpAppModelContext.layerEmpty,
          PreviewAgentActivity.layer,
          Layer.mock(CheckpointService.CheckpointServiceV2)({
            captureBaseline: () => options.onBaseline ?? Effect.void,
          }),
          Layer.mock(TurnItemPositionStore.TurnItemPositionStoreV2)({
            allocate: () => Effect.succeed(1),
          }),
          Layer.mock(EventSink.EventSinkV2)({
            consumeProviderEvents: (source, process, after) =>
              source.pipe(
                Stream.mapEffect((event) => process(event).pipe(Effect.andThen(after))),
                Stream.takeUntil(Boolean),
                Stream.runDrain,
              ),
            write: () => Effect.succeed([]),
            writeWithEffects: (input) =>
              Effect.gen(function* () {
                if (
                  input.events.some(
                    (event) => event.type === "run.updated" && event.runId === ids.runId,
                  )
                ) {
                  yield* options.onFinalized?.(input.events) ?? Effect.void;
                }
                return [];
              }),
            writeIfRunCurrent: () => Effect.succeed({ committed: true, storedEvents: [] }),
          }),
          IdAllocator.layer.pipe(Layer.provide(NodeCrypto.layerSecureRandom)),
          ThreadCommandExecutor.layer,
          DelegateLaunches.layer.pipe(Layer.provide(ProviderInstanceRegistry.layerEmpty)),
          ThreadViewers.layer,
          Layer.mock(ProviderEventIngestor.ProviderEventIngestorV2)({
            ingestNormalized: (input) =>
              (options.onIngest?.(input.event) ?? Effect.void).pipe(Effect.as([])),
          }),
          ServerSettings.layerTest(),
          Layer.succeed(CourseService.CourseService, {
            ...CourseService.unavailable,
            isPrepThread: (threadId) =>
              Effect.succeed(options.prepThread === true && threadId === ids.threadId),
          }),
        ),
      ),
      Layer.provide(NodeServices.layer),
    );

    yield* Effect.gen(function* () {
      const runExecution = yield* RunExecutionService.RunExecutionServiceV2;
      yield* runExecution.startRootRun({
        commandId: CommandId.make(`command:${key}`),
        appThread: {
          ...rootAppThread(ids.threadId),
          ...(options.appThreadTitle === undefined ? {} : { title: options.appThreadTitle }),
          ...(options.lesson === true
            ? { lesson: { topic: "forces", depth: "working", purpose: "outcome" } as const }
            : {}),
          // Only its presence matters to the run.
          ...(options.sideChat === true ? { sideChat: {} as OrchestrationV2SideChat } : {}),
        },
        providerSessionId: ProviderSessionId.make(`session:${key}`),
        session: {
          events: Stream.empty,
          providerSession: {
            capabilities: { sessions: { supportsMultipleProviderThreadsPerSession: false } },
          },
          subscribeEvents: () =>
            Effect.sync(() => ({
              events: Stream.fromIterable(makeEvents(ids)),
              close: Deferred.succeed(ingestionDone, undefined),
            })),
          startTurn: () => Effect.void,
        } as unknown as ProviderAdapter.ProviderAdapterSessionRuntime,
        run: {
          id: ids.runId,
          threadId: ids.threadId,
          ordinal: 1,
          providerInstanceId,
        } as OrchestrationV2Run,
        rootNode: { id: ids.rootNodeId } as OrchestrationV2ExecutionNode,
        checkpointScope: {
          id: CheckpointScopeId.make(`checkpoint-scope:${key}`),
        } as OrchestrationV2CheckpointScope,
        providerThread: {
          id: ids.providerThreadId,
          driver,
        } as OrchestrationV2ProviderThread,
        attempt: {
          id: ids.attemptId,
          providerTurnId: ids.rootProviderTurnId,
        } as OrchestrationV2RunAttempt,
        attemptId: ids.attemptId,
        providerTurnOrdinal: 1,
        message: {
          messageId: MessageId.make(`message:${key}:user`),
          text: "Start a background item and finish.",
          attachments: [],
          createdBy: "user",
          creationSource: "web",
        },
        modelSelection: { instanceId: providerInstanceId, model: "gpt-5.4" },
        runtimePolicy: {
          runtimeMode: "full-access",
          interactionMode: "default",
          cwd: process.cwd(),
          approvalPolicy: "never",
          sandboxPolicy: {
            type: "readOnly",
            access: { type: "fullAccess" },
            networkAccess: false,
          },
        },
      });
    }).pipe(Effect.provide(layerTest));

    yield* Deferred.await(ingestionDone);
  });
}

it.effect.each([
  { name: "a coding thread captures", lesson: false, baselines: 1 },
  { name: "a lesson, which shares its checkout, never captures", lesson: true, baselines: 0 },
])("$name a checkpoint baseline before its turn", ({ lesson, baselines }) =>
  Effect.gen(function* () {
    const captured = yield* Ref.make(0);
    yield* runBackgroundItemScenario(
      `lesson-baseline-${lesson}`,
      (ids) => [rootTerminalEvent(ids, "completed")],
      { lesson, onBaseline: Ref.update(captured, (count) => count + 1) },
    );
    assert.equal(yield* Ref.get(captured), baselines);
  }),
);

it.effect.each([
  {
    name: "a coding thread keeps",
    lesson: false,
    expected: ["Card answer: 30 N", '{"answer":"30 N"}'],
  },
  { name: "a lesson stores no", lesson: true, expected: ["", "null"] },
])("$name reasoning text or refused card input", ({ lesson, expected }) =>
  Effect.gen(function* () {
    const texts = yield* Ref.make<ReadonlyArray<string>>([]);
    yield* runBackgroundItemScenario(
      `lesson-thoughts-${lesson}`,
      (ids) => [
        {
          type: "turn_item.updated",
          driver,
          turnItem: {
            ...makeLinkedChildTurnItemFixture({ ids, driver, type: "reasoning" }),
            id: ids.itemId,
            threadId: ids.threadId,
            runId: ids.runId,
            nodeId: ids.rootNodeId,
            status: "completed",
            text: "Card answer: 30 N",
            streaming: false,
          },
        } as ProviderAdapter.ProviderAdapterEvent,
        {
          type: "turn_item.updated",
          driver,
          turnItem: {
            ...makeLinkedChildTurnItemFixture({ ids, driver, type: "command_execution" }),
            id: TurnItemId.make(`${ids.itemId}:card`),
            threadId: ids.threadId,
            runId: ids.runId,
            nodeId: ids.rootNodeId,
            status: "failed",
            type: "dynamic_tool",
            toolName: "quiz_card",
            input: { answer: "30 N" },
            output: { isError: true, content: [{ type: "text", text: "Refused." }] },
          },
        } as ProviderAdapter.ProviderAdapterEvent,
        rootTerminalEvent(ids, "completed"),
      ],
      {
        lesson,
        onIngest: (event) =>
          event.type === "turn_item.updated" && event.turnItem.type === "reasoning"
            ? Ref.update(texts, (current) => [
                ...current,
                (event.turnItem as { readonly text: string }).text,
              ])
            : event.type === "turn_item.updated" && event.turnItem.type === "dynamic_tool"
              ? Ref.update(texts, (current) => [
                  ...current,
                  JSON.stringify((event.turnItem as { readonly input: unknown }).input),
                ])
              : Effect.void,
      },
    );
    assert.deepEqual(yield* Ref.get(texts), expected);
  }),
);

it.effect.each([
  {
    name: "a coding thread keeps",
    lesson: false,
    expected: ["https://ocw.example/ps1-sol.pdf", "https://ocw.example/ps1-sol.pdf"],
  },
  { name: "a lesson stores no", lesson: true, expected: [] },
])("$name web search result links", ({ lesson, expected }) =>
  Effect.gen(function* () {
    const urls = yield* Ref.make<ReadonlyArray<string>>([]);
    yield* runBackgroundItemScenario(
      `lesson-search-${lesson}`,
      (ids) => [
        {
          type: "turn_item.updated",
          driver,
          turnItem: {
            ...makeLinkedChildTurnItemFixture({ ids, driver, type: "command_execution" }),
            id: ids.itemId,
            threadId: ids.threadId,
            runId: ids.runId,
            nodeId: ids.rootNodeId,
            status: "completed",
            type: "web_search",
            // Codex names an opened page by its address.
            patterns: ["8.01SC problem set solutions", "https://ocw.example/ps1-sol.pdf"],
            results: [{ title: "PS1 solutions", url: "https://ocw.example/ps1-sol.pdf" }],
          },
        } as ProviderAdapter.ProviderAdapterEvent,
        rootTerminalEvent(ids, "completed"),
      ],
      {
        lesson,
        onIngest: (event) =>
          event.type === "turn_item.updated" && event.turnItem.type === "web_search"
            ? Ref.update(urls, (current) => {
                const item = event.turnItem as {
                  readonly patterns?: ReadonlyArray<string>;
                  readonly results?: ReadonlyArray<{ readonly url?: string }>;
                };
                return [
                  ...current,
                  ...(item.patterns ?? []).filter((pattern) => pattern.includes("://")),
                  ...(item.results ?? []).flatMap((result) => (result.url ? [result.url] : [])),
                ];
              })
            : Effect.void,
      },
    );
    assert.deepEqual(yield* Ref.get(urls), expected);
  }),
);

it.effect("a lesson keeps the lesson plan from course_update but nothing else in it", () =>
  Effect.gen(function* () {
    const outputs = yield* Ref.make<ReadonlyArray<unknown>>([]);
    const lessonPlan =
      "**Lesson plan: Robotics** (you are on 1.2)\n\n- 1.1 Frames\n- **1.2 Poses** ← you are here";
    yield* runBackgroundItemScenario(
      "lesson-plan-redaction",
      (ids) => [
        {
          type: "turn_item.updated",
          driver,
          turnItem: {
            ...makeLinkedChildTurnItemFixture({ ids, driver, type: "command_execution" }),
            id: ids.itemId,
            threadId: ids.threadId,
            runId: ids.runId,
            nodeId: ids.rootNodeId,
            status: "completed",
            type: "dynamic_tool",
            toolName: "mcp__t3-code__course_update",
            input: { position: { unit: 2 } },
            output: {
              structuredContent: { position: { unit: 2 }, lessonPlan, quiz: "answer 30 N" },
            },
          },
        } as ProviderAdapter.ProviderAdapterEvent,
        rootTerminalEvent(ids, "completed"),
      ],
      {
        lesson: true,
        onIngest: (event) =>
          event.type === "turn_item.updated" && event.turnItem.type === "dynamic_tool"
            ? Ref.update(outputs, (current) => [
                ...current,
                (event.turnItem as { readonly output?: unknown }).output,
              ])
            : Effect.void,
      },
    );
    // APP-224: the plan was dropped here, so its "you are here" never moved.
    assert.deepEqual(yield* Ref.get(outputs), [{ courseOutline: lessonPlan }]);
  }),
);

it("resolves every course answer tool before redacting", () => {
  // A lesson's web_read can open a pset solution page; clients get only the compacted row.
  assert.isTrue(RunExecutionService.COURSE_ANSWER_TOOLS.has("web_read"));
  for (const name of RunExecutionService.COURSE_ANSWER_TOOLS) {
    assert.strictEqual(resolveT3McpToolId(`mcp__t3-code__${name}`), name);
  }
});

it.effect.each([
  {
    name: "a course's renamed prep thread stores no",
    prepThread: true,
    title: "Mechanics notes",
    expected: [
      "",
      { output: { closedCardItemId: "card-1" }, input: { pset: 1 } },
      { output: null, input: null },
      { output: null, input: null },
    ],
  },
  {
    name: "a user thread titled Prep: keeps its",
    prepThread: false,
    title: "Prep: Mechanics",
    expected: [
      "answer 30 N",
      {
        output: { references: [{ answers: "30 N" }], closedCardItemId: "card-1" },
        input: { pset: 1 },
      },
      {
        output: { text: "Problem 1 solution: 30 N" },
        input: { url: "https://acme.example/pset-1.pdf" },
      },
      {
        output: { started: true, units: [1] },
        input: { solutionLeads: ["https://acme.example/solutions"] },
      },
    ],
  },
])("$name reasoning or course answers", ({ prepThread, title, expected }) =>
  Effect.gen(function* () {
    const observed = yield* Ref.make<ReadonlyArray<unknown>>([]);
    yield* runBackgroundItemScenario(
      `course-answer-leaks-${prepThread}`,
      (ids) => [
        {
          type: "turn_item.updated",
          driver,
          turnItem: {
            ...makeLinkedChildTurnItemFixture({ ids, driver, type: "reasoning" }),
            id: ids.itemId,
            threadId: ids.threadId,
            runId: ids.runId,
            nodeId: ids.rootNodeId,
            status: "completed",
            text: "answer 30 N",
            streaming: false,
          },
        } as ProviderAdapter.ProviderAdapterEvent,
        {
          type: "turn_item.updated",
          driver,
          turnItem: {
            ...makeLinkedChildTurnItemFixture({ ids, driver, type: "command_execution" }),
            id: TurnItemId.make(`${ids.itemId}:problems`),
            threadId: ids.threadId,
            runId: ids.runId,
            nodeId: ids.rootNodeId,
            status: "completed",
            type: "dynamic_tool",
            toolName: "course_problems",
            input: { pset: 1 },
            output: { references: [{ answers: "30 N" }], closedCardItemId: "card-1" },
          },
        } as ProviderAdapter.ProviderAdapterEvent,
        {
          type: "turn_item.updated",
          driver,
          turnItem: {
            ...makeLinkedChildTurnItemFixture({ ids, driver, type: "command_execution" }),
            id: TurnItemId.make(`${ids.itemId}:reference`),
            threadId: ids.threadId,
            runId: ids.runId,
            nodeId: ids.rootNodeId,
            status: "completed",
            type: "dynamic_tool",
            toolName: "mcp__t3-code__course_reference_fetch",
            input: { url: "https://acme.example/pset-1.pdf" },
            output: { text: "Problem 1 solution: 30 N" },
          },
        } as ProviderAdapter.ProviderAdapterEvent,
        {
          type: "turn_item.updated",
          driver,
          turnItem: {
            ...makeLinkedChildTurnItemFixture({ ids, driver, type: "command_execution" }),
            id: TurnItemId.make(`${ids.itemId}:prepare`),
            threadId: ids.threadId,
            runId: ids.runId,
            nodeId: ids.rootNodeId,
            status: "completed",
            type: "dynamic_tool",
            toolName: "course_prepare",
            input: { solutionLeads: ["https://acme.example/solutions"] },
            output: { started: true, units: [1] },
          },
        } as ProviderAdapter.ProviderAdapterEvent,
        rootTerminalEvent(ids, "completed"),
      ],
      {
        appThreadTitle: title,
        prepThread,
        onIngest: (event) => {
          if (event.type !== "turn_item.updated") return Effect.void;
          const item = event.turnItem;
          if (item.type === "reasoning")
            return Ref.update(observed, (current) => [...current, item.text]);
          if (item.type === "dynamic_tool")
            return Ref.update(observed, (current) => [
              ...current,
              { output: item.output, input: item.input },
            ]);
          return Effect.void;
        },
      },
    );
    assert.deepEqual(yield* Ref.get(observed), expected);
  }),
);

it.effect("settles a lesson subagent's open thought without its text", () =>
  Effect.gen(function* () {
    const ids = backgroundScenarioIds("lesson-child-thought");
    const finalized = yield* Ref.make<ReadonlyArray<OrchestrationV2DomainEvent>>([]);
    yield* runBackgroundItemScenario(
      "lesson-child-thought",
      (ids) => [
        childThreadCreatedEvent(ids),
        {
          type: "turn_item.updated",
          driver,
          turnItem: {
            ...makeLinkedChildTurnItemFixture({ ids, driver, type: "reasoning" }),
            text: "Card answer: 30 N",
            streaming: false,
          },
        } as ProviderAdapter.ProviderAdapterEvent,
        linkedSubagentEvent(ids, "running"),
        rootTerminalEvent(ids, "interrupted"),
      ],
      { sideChat: true, onFinalized: (written) => Ref.set(finalized, written) },
    );
    const settled = (yield* Ref.get(finalized)).flatMap((event) =>
      event.type === "turn-item.updated" && event.payload.id === ids.childItemId
        ? [event.payload]
        : [],
    );
    assert.equal(settled.length, 1);
    assert.equal("text" in settled[0]! ? settled[0].text : null, "");
  }),
);
