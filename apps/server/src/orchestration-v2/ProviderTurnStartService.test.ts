import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, vi } from "vite-plus/test";
import { it as effectIt } from "@effect/vitest";
import {
  CheckpointScopeId,
  MessageId,
  NodeId,
  ProviderSessionId,
  ProviderThreadId,
  RunAttemptId,
  RunId,
  ThreadId,
  ProjectId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ServerSettingsError } from "@t3tools/contracts/settings";
import { type ServerProvider } from "@t3tools/contracts/server";
import {
  type OrchestrationV2SideChat,
  type OrchestrationV2ThreadProjection,
  OrchestrationV2DomainEvent,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import { ThreadWorktreeRestore } from "../workspace/restoreMissingWorktree.ts";
import { layerNoTaskFolders } from "../../testkit/ProviderTurnStartFixtures.ts";
import * as ProjectSetupScriptRunner from "../project/ProjectSetupScriptRunner.ts";
import * as ProviderAuthService from "../provider/ProviderAuthService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as BackgroundCompactionService from "./BackgroundCompactionService.ts";
import * as ContextHandoffService from "./ContextHandoffService.ts";
import * as DelegateLaunches from "./DelegateLaunches.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as EventSink from "./EventSink.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProviderTurnStart from "./ProviderTurnStartService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as RunExecutionService from "./RunExecutionService.ts";
import * as ProviderUsageAnalytics from "../telemetry/ProviderUsageAnalytics.ts";
import * as RuntimePolicy from "./RuntimePolicy.ts";
import {
  sideChatLateSummaryHandoffId,
  sideChatOpeningHandoffId,
} from "./sideChat/sideChatOpening.ts";
import { withSideChatWordsFirstNote } from "./sideChat/sideChatText.ts";
import * as TurnItemPositionStore from "./TurnItemPositionStore.ts";

const isDomainEvent = Schema.is(OrchestrationV2DomainEvent);

function makeLocalCommandHarness(input: {
  readonly text: string;
  readonly failReadsAfterRunning?: boolean;
  /** A T3 Learn side chat: the thread's top-level `sideChat`. */
  readonly lessonSideChat?: OrchestrationV2SideChat;
  readonly awaitSettled?: EffectOutbox.EffectOutboxV2Shape["awaitSettled"];
  readonly settings?: Parameters<typeof ServerSettings.layerTest>[0];
  readonly providers?: ReadonlyArray<ServerProvider>;
  readonly captureProviderTurn?: boolean;
  readonly failSettings?: boolean;
  readonly createdBy?: "agent";
}) {
  const now = DateTime.makeUnsafe("2026-09-04T12:00:00Z");
  const threadId = ThreadId.make("thread-native-account-command");
  const runId = RunId.make("run-native-account-command");
  const rootNodeId = NodeId.make("root-native-account-command");
  const attemptId = RunAttemptId.make("attempt-native-account-command");
  const providerThreadId = ProviderThreadId.make("new-provider-thread");
  const providerSessionId = ProviderSessionId.make("new-provider-session");
  const newInstanceId = ProviderInstanceId.make("codex-personal");
  const checkpointScopeId = CheckpointScopeId.make("scope-native-account-command");
  const messageId = MessageId.make("message-native-account-command");
  const run: OrchestrationV2ThreadProjection["runs"][number] = {
    id: runId,
    threadId,
    ordinal: 2,
    providerInstanceId: newInstanceId,
    modelSelection: { instanceId: newInstanceId, model: "gpt-5.4" },
    providerThreadId,
    userMessageId: messageId,
    rootNodeId,
    activeAttemptId: attemptId,
    status: "starting",
    requestedAt: now,
    startedAt: null,
    completedAt: null,
    checkpointId: null,
    contextHandoffId: null,
  };
  const providerThread: OrchestrationV2ThreadProjection["providerThreads"][number] = {
    id: providerThreadId,
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: newInstanceId,
    providerSessionId,
    appThreadId: threadId,
    ownerNodeId: null,
    nativeThreadRef: null,
    nativeConversationHeadRef: null,
    status: "not_loaded",
    firstRunOrdinal: 2,
    lastRunOrdinal: 2,
    handoffIds: [],
    forkedFrom: null,
    createdAt: now,
    updatedAt: now,
  };
  const message: OrchestrationV2ThreadProjection["messages"][number] = {
    id: messageId,
    threadId,
    runId,
    nodeId: rootNodeId,
    role: "user",
    text: input.text,
    attachments: [],
    streaming: false,
    createdBy: input.createdBy ?? "user",
    creationSource: input.createdBy === undefined ? "web" : "mcp",
    createdAt: now,
    updatedAt: now,
  };
  let projection: OrchestrationV2ThreadProjection = {
    thread: {
      id: threadId,
      activeProviderThreadId: providerThreadId,
      projectId: ProjectId.make("project-native-account-command"),
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
      ...(input.lessonSideChat === undefined ? {} : { sideChat: input.lessonSideChat }),
    } as OrchestrationV2ThreadProjection["thread"],
    runs: [run],
    attempts: [
      {
        id: attemptId,
        runId,
        rootNodeId,
        attemptOrdinal: 1,
        providerInstanceId: newInstanceId,
        providerThreadId,
        providerTurnId: null,
        reason: "initial",
        status: "pending",
        startedAt: null,
        completedAt: null,
      },
    ],
    nodes: [
      {
        id: rootNodeId,
        threadId,
        runId,
        parentNodeId: null,
        rootNodeId,
        kind: "root_turn",
        status: "pending",
        countsForRun: true,
        providerThreadId,
        providerTurnId: null,
        nativeItemRef: null,
        runtimeRequestId: null,
        checkpointScopeId,
        startedAt: null,
        completedAt: null,
      },
    ],
    providerThreads: [providerThread],
    messages: [message],
    checkpointScopes: [
      {
        id: checkpointScopeId,
        threadId,
        runId,
        nodeId: rootNodeId,
        parentScopeId: null,
        providerThreadId,
        kind: "root_run",
        ordinalWithinParent: 0,
        advancesAppRunCount: true,
        cwd: "/tmp/native-account-command",
        createdAt: now,
      },
    ],
    providerSessions: [],
    providerTurns: [],
    contextHandoffs: [],
    contextTransfers: [],
    turnItems: [],
    visibleTurnItems: [],
    runtimeRequests: [],
    subagents: [],
    plans: [],
    checkpoints: [],
    updatedAt: now,
  };
  const providerTexts: string[] = [];
  const events: Array<OrchestrationV2DomainEvent> = [];
  const providerSession = {
    id: providerSessionId,
    driver: providerThread.driver,
    providerInstanceId: newInstanceId,
    status: "ready",
    cwd: "/tmp/native-account-command",
    model: null,
    capabilities: CodexProviderCapabilities,
    createdAt: now,
    updatedAt: now,
    lastError: null,
  };
  const startRootRun = vi.fn<
    (
      input: RunExecutionService.RunExecutionServiceV2StartRootRunInput,
    ) => Effect.Effect<void, RunExecutionService.RunExecutionServiceV2Error>
  >((runInput) =>
    input.captureProviderTurn === true
      ? runInput.session
          .startTurn({
            appThread: runInput.appThread,
            threadId,
            runId,
            runOrdinal: runInput.run.ordinal,
            ...(runInput.nativeThreadHasTurns === undefined
              ? {}
              : { nativeThreadHasTurns: runInput.nativeThreadHasTurns }),
            providerTurnOrdinal: runInput.providerTurnOrdinal,
            attemptId: runInput.attemptId,
            rootNodeId: runInput.rootNode.id,
            providerThread: runInput.providerThread,
            message: runInput.message,
            modelSelection: runInput.modelSelection,
            runtimePolicy: runInput.runtimePolicy,
          })
          .pipe(Effect.asVoid, Effect.orDie)
      : Effect.void,
  );
  const failReadIfRunning = Effect.suspend(() =>
    input.failReadsAfterRunning === true &&
    input.captureProviderTurn !== true &&
    projection.runs.find((candidate) => candidate.id === runId)?.status === "running"
      ? Effect.fail(
          new ProjectionStore.ProjectionStoreReadError({ threadId, cause: "database unavailable" }),
        )
      : Effect.void,
  );
  const writeIfRunCurrent = vi.fn<EventSink.EventSinkV2["Service"]["writeIfRunCurrent"]>(
    ({ events: incoming, activeAttemptId, expectedStatus }) =>
      Effect.sync(() => {
        const current = projection.runs.find((candidate) => candidate.id === runId);
        const committed =
          current !== undefined &&
          current.activeAttemptId === activeAttemptId &&
          current.status === expectedStatus;
        if (committed) {
          for (const event of incoming) {
            expect(isDomainEvent(event)).toBe(true);
            events.push(event);
            projection = ProjectionStore.applyToProjection(projection, event);
          }
        }
        return { committed, storedEvents: [] };
      }),
  );
  const resolveRuntimePolicy = vi.fn(
    ({ thread }: Parameters<RuntimePolicy.RuntimePolicyV2Shape["resolve"]>[0]) =>
      Effect.succeed({
        cwd: thread.worktreePath ?? "/tmp/native-account-command",
        runtimeMode: thread.runtimeMode,
      } as never),
  );
  const getThreadRecords = vi.fn<ProjectionStore.ProjectionStoreV2Shape["getThreadRecords"]>(() =>
    Effect.succeed(projection),
  );
  const getTurnStartContext = vi.fn(() =>
    Effect.succeed({
      ...projection,
      omittedCompletedRuns: false,
      routableSubagents: (projection.subagents ?? [])
        .filter(
          (subagent) => subagent.origin === "provider_native" && subagent.status === "completed",
        )
        .map(({ childThreadId, providerThreadId }) => ({
          childThreadId,
          providerThreadId,
        })),
      hasConversation: projection.messages.some(
        (m) =>
          m.role === "user" &&
          (m.text.trim().toLowerCase() !== "/compact" || m.attachments.length > 0),
      ),
    }),
  );
  const getInheritedBackgroundTurnItems = vi.fn<
    ProjectionStore.ProjectionStoreV2Shape["getInheritedBackgroundTurnItems"]
  >((params) =>
    Effect.as(
      failReadIfRunning,
      RunExecutionService.selectInheritedBackgroundTurnItems({
        threadId: params.threadId,
        currentProviderThreadId: params.currentProviderThreadId,
        currentRunOrdinal: params.currentRunOrdinal,
        runs: projection.runs,
        turnItems: projection.turnItems,
      }),
    ),
  );
  const getThread = vi.fn<ProjectionStore.ProjectionStoreV2Shape["getThread"]>(() =>
    Effect.as(failReadIfRunning, projection.thread),
  );
  const getRun = vi.fn<ProjectionStore.ProjectionStoreV2Shape["getRun"]>((_threadId, id) =>
    Effect.as(
      failReadIfRunning,
      projection.runs.find((candidate) => candidate.id === id),
    ),
  );
  const layer = ProviderTurnStart.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.succeed(input.providers ?? []),
          refreshWorkspaceSnapshot: () => Effect.succeed(input.providers ?? []),
        }),
        BackgroundCompactionService.layer,
        DelegateLaunches.layer.pipe(Layer.provide(ProviderInstanceRegistry.layerEmpty)),
        Layer.mock(ContextHandoffService.ContextHandoffServiceV2)({}),
        Layer.mock(EventSink.EventSinkV2)({
          writeIfRunCurrent,
          write: ({ events: incoming }) =>
            Effect.sync(() => {
              for (const event of incoming) {
                events.push(event);
                projection = ProjectionStore.applyToProjection(projection, event);
              }
              return [];
            }),
        }),
        IdAllocator.layer.pipe(Layer.provide(NodeCrypto.layerSecureRandom)),
        Layer.mock(TurnItemPositionStore.TurnItemPositionStoreV2)({}),
        Layer.mock(ProjectSetupScriptRunner.ProjectSetupScriptRunner)({}),
        Layer.mock(ThreadWorktreeRestore)({ pendingSetup: () => Effect.undefined }),
        Path.layer,
        NodeCrypto.layer,
        Layer.mock(ServerConfig.ServerConfig)({
          worktreesDir: "/tmp/provider-turn-start-worktrees",
          stateDir: "/tmp/provider-turn-start-state",
        } as ServerConfig.ServerConfig["Service"]),
        input.failSettings === true
          ? Layer.mock(ServerSettings.ServerSettingsService)({
              getSettings: Effect.fail(
                new ServerSettingsError({
                  settingsPath: "<test>",
                  operation: "read-file",
                  cause: new Error("settings read failed"),
                }),
              ),
            })
          : ServerSettings.layerTest(input.settings),
        layerNoTaskFolders,
        FileSystem.layerNoop({ exists: () => Effect.succeed(true) }),
        Layer.mock(GitWorkflow.GitWorkflowService)({
          repositoryRoot: () => Effect.succeed(null),
        }),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(ProjectStore.ProjectStoreV2)({
          get: () =>
            Effect.succeedSome({
              workspaceRoot: "/tmp/native-account-project",
              trackedFolders: [],
            } as never),
        }),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getThreadRecords,
          getTurnStartContext,
          getTurnItem: () => Effect.succeed(null),
          getInheritedBackgroundTurnItems,
          getThread,
          getRun,
          getTurnStartHistory: () => Effect.succeed([]),
          sumTurnStartHistory: () => Effect.succeed(0),
          getProviderSwitchHistory: () => Effect.succeed([]),
          getProviderWakeUpIds: () => Effect.succeed(new Set<never>()),
        }),
        Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({
          holdForTurnStart: (_input, effect) => effect,
          open: () =>
            Effect.succeed({
              driver: providerThread.driver,
              providerSession,
              ensureThread: () => Effect.succeed(providerThread),
              resumeThread: () => Effect.succeed(projection.providerThreads[0]),
              ...(input.captureProviderTurn === true
                ? {
                    startTurn: (turn: ProviderAdapter.ProviderAdapterTurnInput) =>
                      Effect.sync(() => {
                        providerTexts.push(turn.message.text);
                      }),
                  }
                : {}),
            } as never),
        }),
        Layer.mock(ProviderAuthService.ProviderAuthService)({}),
        Layer.mock(RunExecutionService.RunExecutionServiceV2)({
          startRootRun,
          forkBaseline: () => Effect.succeed(Effect.void),
        }),
        Layer.succeed(ProviderUsageAnalytics.ProviderTurnAnalytics, {
          runStarted: () => Effect.void,
          turnCompleted: () => Effect.void,
          runSettled: () => Effect.void,
        }),
        Layer.mock(RuntimePolicy.RuntimePolicyV2)({
          resolve: resolveRuntimePolicy,
        }),
        Layer.mock(EffectOutbox.EffectOutboxV2)(
          input.awaitSettled === undefined ? {} : { awaitSettled: input.awaitSettled },
        ),
      ),
    ),
  );
  return {
    setProjection: (next: OrchestrationV2ThreadProjection) => {
      projection = next;
    },
    startRootRun,
    events,
    providerTexts,
    projection: () => projection,
    start: Effect.gen(function* () {
      yield* (yield* ProviderTurnStart.ProviderTurnStartServiceV2).start({ threadId, runId });
    }).pipe(Effect.provide(layer)),
  };
}

const SIDE_CHAT_OPENING_REQUEST_ID = "command-side-chat-open";
const pendingSideChat: OrchestrationV2SideChat = {
  lessonThreadId: ThreadId.make("thread-lesson"),
  anchor: {
    threadId: ThreadId.make("thread-lesson"),
    messageId: MessageId.make("message-lesson-reply"),
    start: 0,
    end: 17,
    prefix: "",
    suffix: "",
  },
  excerpt: "observation space",
  excerptContext: "",
  label: "observation space",
  opening: { status: "pending", text: null, requestId: SIDE_CHAT_OPENING_REQUEST_ID },
  done: null,
};
const openingSummaryText = (events: ReadonlyArray<OrchestrationV2DomainEvent>) =>
  events.flatMap((event) =>
    event.type === "context-handoff.updated" ? [event.payload.summaryText] : [],
  );

effectIt.effect.each([
  { name: "a retried start already has its opening context", earlierRun: false },
  { name: "an earlier run already had the opening context", earlierRun: true },
])("does not wait for a side chat's opening summary when $name", ({ earlierRun }) =>
  Effect.gen(function* () {
    const awaitSettled = vi.fn(() => Effect.void);
    const harness = makeLocalCommandHarness({
      text: "Continue",
      failReadsAfterRunning: true,
      lessonSideChat: pendingSideChat,
      awaitSettled,
    });
    const projection = harness.projection();
    const run = projection.runs.at(-1)!;
    const handoffRunId = earlierRun ? RunId.make("run-side-chat-earlier") : run.id;
    harness.setProjection({
      ...projection,
      contextHandoffs: [
        {
          id: sideChatOpeningHandoffId(handoffRunId),
          transferId: null,
          threadId: run.threadId,
          targetRunId: handoffRunId,
          fromProviderThreadIds: [],
          toProviderThreadId: projection.providerThreads.at(-1)!.id,
          coveredRunOrdinals: { from: 1, to: 1 },
          strategy: "manual_context",
          status: "ready",
          summaryMessageId: null,
          summaryText: "Earlier opening context",
          createdByProviderInstanceId: null,
          createdAt: run.requestedAt,
          updatedAt: run.requestedAt,
        },
      ],
    });

    yield* harness.start;

    expect(awaitSettled).not.toHaveBeenCalled();
    expect(harness.startRootRun).toHaveBeenCalledOnce();
  }),
);

effectIt.effect("starts with the fallback context when waiting for the opening summary fails", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "What is an observation space?",
      failReadsAfterRunning: true,
      lessonSideChat: pendingSideChat,
      awaitSettled: (effectId) =>
        Effect.fail(new EffectOutbox.EffectOutboxError({ operation: "get", effectId })),
    });

    yield* harness.start;

    expect(harness.startRootRun).toHaveBeenCalledOnce();
    const summaries = openingSummaryText(harness.events);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toContain("The lesson summary is unavailable.");
  }),
);

effectIt.effect.each([{ status: "failed" }, { status: "cancelled" }] as const)(
  "does not build a second opening context when a $status first run left one unsent",
  ({ status }) =>
    Effect.gen(function* () {
      const harness = makeLocalCommandHarness({
        text: "What is an observation space?",
        failReadsAfterRunning: true,
        captureProviderTurn: true,
        settings: { sideChatSkills: ["review"] },
        providers: [
          {
            instanceId: ProviderInstanceId.make("codex-personal"),
            driver: ProviderDriverKind.make("codex"),
            enabled: true,
            installed: true,
            version: null,
            status: "ready",
            auth: { status: "authenticated" },
            checkedAt: "2026-01-01T00:00:00.000Z",
            models: [],
            slashCommands: [],
            skills: [
              {
                name: "review",
                path: "/skills/review/SKILL.md",
                enabled: true,
                userInvocable: true,
              },
            ],
          } satisfies ServerProvider,
        ],
        lessonSideChat: {
          ...pendingSideChat,
          opening: { ...pendingSideChat.opening, status: "ready", text: "LESSON SUMMARY" },
        },
      });
      const projection = harness.projection();
      const run = projection.runs.at(-1)!;
      const stoppedRunId = RunId.make("run-side-chat-stopped");
      harness.setProjection({
        ...projection,
        runs: [{ ...run, id: stoppedRunId, ordinal: 1, status }, run],
        contextHandoffs: [
          {
            id: sideChatOpeningHandoffId(stoppedRunId),
            transferId: null,
            threadId: run.threadId,
            targetRunId: stoppedRunId,
            fromProviderThreadIds: [],
            toProviderThreadId: projection.providerThreads.at(-1)!.id,
            coveredRunOrdinals: { from: 1, to: 1 },
            strategy: "manual_context",
            status: "ready",
            summaryMessageId: null,
            summaryText: "Summary of the lesson so far:\nLESSON SUMMARY",
            createdByProviderInstanceId: null,
            createdAt: run.requestedAt,
            updatedAt: run.requestedAt,
          },
        ],
      });

      yield* harness.start;

      expect(harness.startRootRun).toHaveBeenCalledOnce();
      expect(harness.events).not.toContainEqual(
        expect.objectContaining({
          type: "context-handoff.updated",
          payload: expect.objectContaining({ id: sideChatOpeningHandoffId(run.id) }),
        }),
      );
      expect(harness.providerTexts).toHaveLength(1);
      expect(harness.providerTexts[0]).toContain("Summary of the lesson so far:\nLESSON SUMMARY");
      expect(
        harness.providerTexts[0]!.endsWith(
          `User message:\n${withSideChatWordsFirstNote("What is an observation space?")}\n$review`,
        ),
      ).toBe(true);
    }),
);

effectIt.effect("uses default side-chat settings when settings cannot be read", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "What is an observation space?",
      captureProviderTurn: true,
      failSettings: true,
      lessonSideChat: {
        ...pendingSideChat,
        opening: { ...pendingSideChat.opening, status: "ready", text: "LESSON SUMMARY" },
      },
    });

    yield* harness.start;

    expect(harness.startRootRun).toHaveBeenCalledOnce();
    const summaries = openingSummaryText(harness.events);
    expect(
      summaries.some((summary) =>
        summary.includes(
          "Answer at their level, briefly and clearly, and stay on the highlighted topic; the lesson continues elsewhere.",
        ),
      ),
    ).toBe(true);
    expect(harness.providerTexts).toHaveLength(1);
    expect(harness.providerTexts[0]).not.toContain("$");
  }),
);

effectIt.effect.each([
  { label: "a learner's side-chat message", sideChat: true, createdBy: undefined, noted: true },
  { label: "an agent's side-chat message", sideChat: true, createdBy: "agent", noted: false },
  { label: "a message in another thread", sideChat: false, createdBy: undefined, noted: false },
] as const)("asks for words before a picture only for $label", ({ sideChat, createdBy, noted }) =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "Can you show me?",
      captureProviderTurn: true,
      ...(createdBy === undefined ? {} : { createdBy }),
      ...(sideChat
        ? {
            lessonSideChat: {
              ...pendingSideChat,
              opening: { ...pendingSideChat.opening, status: "ready", text: "LESSON SUMMARY" },
            },
          }
        : {}),
    });

    yield* harness.start;

    expect(harness.providerTexts).toHaveLength(1);
    expect(harness.providerTexts[0]?.endsWith(withSideChatWordsFirstNote("Can you show me?"))).toBe(
      noted,
    );
    expect(harness.projection().messages.at(-1)?.text).toBe("Can you show me?");
  }),
);

effectIt.effect("leaves a summary that landed before a retried start for the next run", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "What is an observation space?",
      failReadsAfterRunning: true,
      lessonSideChat: {
        ...pendingSideChat,
        opening: { ...pendingSideChat.opening, status: "ready", text: "LESSON SUMMARY" },
      },
    });
    const projection = harness.projection();
    const run = projection.runs.at(-1)!;
    harness.setProjection({
      ...projection,
      contextHandoffs: [
        {
          id: sideChatOpeningHandoffId(run.id),
          transferId: null,
          threadId: run.threadId,
          targetRunId: run.id,
          fromProviderThreadIds: [],
          toProviderThreadId: projection.providerThreads.at(-1)!.id,
          coveredRunOrdinals: { from: 1, to: 1 },
          strategy: "manual_context",
          status: "ready",
          summaryMessageId: null,
          summaryText: "The lesson summary is unavailable.",
          createdByProviderInstanceId: null,
          createdAt: run.requestedAt,
          updatedAt: run.requestedAt,
        },
      ],
    });

    yield* harness.start;

    expect(harness.startRootRun).toHaveBeenCalledOnce();
    expect(
      harness.events.flatMap((event) =>
        event.type === "context-handoff.updated" ? [event.payload.id] : [],
      ),
    ).not.toContain(sideChatLateSummaryHandoffId(run.id));
  }),
);
