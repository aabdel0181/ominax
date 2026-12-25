import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ClaudeSettings } from "@t3tools/contracts/settings";
import {
  CommandId,
  MessageId,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ClaudeAdapter from "../Adapters/ClaudeAdapter.ts";
import { makeFakeClaudeQueryRunner } from "../Adapters/ClaudeQueryFake.ts";
import { CodexProviderCapabilities } from "../Adapters/CodexAdapterSupport.ts";
import * as EffectWorker from "../EffectWorker.ts";
import * as Orchestrator from "../Orchestrator.ts";
import * as ProjectionStore from "../ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../../testkit/ProviderReplayHarness.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

const instanceId = ProviderInstanceId.make("claudeAgent");
const claudeSettings = Schema.decodeSync(ClaudeSettings)({});
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("claudeAgent"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed"),
} as ProviderAdapter.ProviderAdapter["Service"];
const layerDatabase = SqlitePersistence.layerMemory;
const layerTest = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layer), Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "lesson-ultracode" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

const ultracode = {
  instanceId,
  model: "claude-opus-5-5",
  options: [
    { id: "effort", value: "ultracode" },
    { id: "fastMode", value: false },
  ],
};
const capped = [
  { id: "effort", value: "xhigh" },
  { id: "fastMode", value: false },
  { id: "ultracode", value: false },
];

it.layer(layerTest)("lesson Ultracode cap", (it) => {
  it.effect("lessons never run at Ultracode, at creation or on a later send", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threadId = ThreadId.make("thread:lesson-ultracode");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create:lesson-ultracode"),
        threadId,
        projectId: ProjectId.make("project:lesson-ultracode"),
        title: "Lesson",
        lesson: { topic: "CW2", depth: "deep", purpose: "outcome" },
        modelSelection: ultracode,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      assert.deepEqual((yield* projections.getThread(threadId)).modelSelection.options, capped);

      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("send:lesson-ultracode"),
        threadId,
        messageId: MessageId.make("message:lesson-ultracode"),
        text: "teach me",
        attachments: [],
        modelSelection: ultracode,
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      const { runs } = yield* projections.getThreadProjection(threadId);
      assert.deepEqual(runs.at(-1)?.modelSelection.options, capped);

      // An agent's queued send names no model, so it takes the thread's stored pick.
      yield* orchestrator.dispatch({
        type: "thread.model-selection.set",
        commandId: CommandId.make("set:lesson-ultracode"),
        threadId,
        modelSelection: ultracode,
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("queue:lesson-ultracode"),
        threadId,
        messageId: MessageId.make("message:lesson-ultracode-queued"),
        text: "and then",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "mcp",
      });
      const queued = (yield* projections.getThreadProjection(threadId)).runs.at(-1);
      assert.equal(queued?.status, "queued");
      assert.deepEqual(queued?.modelSelection.options, capped);

      yield* orchestrator.dispatch({
        type: "queued-run.edit",
        commandId: CommandId.make("edit:lesson-ultracode-queued"),
        threadId,
        runId: queued!.id,
        text: "and then, harder",
        modelSelection: ultracode,
      });
      const edited = (yield* projections.getThreadProjection(threadId)).runs.at(-1);
      assert.deepEqual(edited?.modelSelection.options, capped);
    }),
  );

  it.effect("a queued scheduled delivery starts on the lesson's pick, capped", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threadId = ThreadId.make("thread:lesson-ultracode-scheduled");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create:lesson-ultracode-scheduled"),
        threadId,
        projectId: ProjectId.make("project:lesson-ultracode"),
        title: "Lesson",
        lesson: { topic: "CW2", depth: "deep", purpose: "outcome" },
        modelSelection: ultracode,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("send:lesson-ultracode-scheduled"),
        threadId,
        messageId: MessageId.make("message:lesson-ultracode-scheduled-first"),
        text: "teach me",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      // Scheduled tasks send with no model, so the run follows the thread's pick when it starts.
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("scheduled:lesson-ultracode"),
        threadId,
        messageId: MessageId.make("message:lesson-ultracode-scheduled"),
        scheduledTaskId: ScheduledTaskId.make("task:lesson-ultracode"),
        text: "daily review",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      });
      const { runs } = yield* projections.getThreadProjection(threadId);
      const [first, scheduled] = runs;
      assert.equal(scheduled?.status, "queued");
      yield* orchestrator.dispatch({
        type: "run.interrupt",
        commandId: CommandId.make("stop:lesson-ultracode-scheduled"),
        threadId,
        runId: first!.id,
        holdQueue: true,
      });
      yield* orchestrator.dispatch({
        type: "thread.model-selection.set",
        commandId: CommandId.make("set:lesson-ultracode-scheduled"),
        threadId,
        modelSelection: ultracode,
      });
      yield* orchestrator.dispatch({
        type: "queue.resume",
        commandId: CommandId.make("resume:lesson-ultracode-scheduled"),
        threadId,
      });
      yield* orchestrator.resumeQueuedRuns;

      const started = (yield* projections.getThreadProjection(threadId)).runs.find(
        (run) => run.id === scheduled!.id,
      );
      assert.notEqual(started?.status, "queued");
      assert.deepEqual(started?.modelSelection.options, capped);
    }),
  );
});

// A live effort change on a running Claude turn is capped too (provider-session.apply-model-selection).
it.effect("a live effort change on a running lesson turn reaches Claude capped", () =>
  Effect.gen(function* () {
    const cwd = yield* checkpointWorkspace("lesson-ultracode-live-effort");
    const fake = yield* makeFakeClaudeQueryRunner({ manual: true });
    const claude = yield* ClaudeAdapter.makeClaudeAdapter({
      instanceId,
      settings: claudeSettings,
      environment: {},
      attachmentsDir: cwd,
      fileSystem: yield* FileSystem.FileSystem,
      path: yield* Path.Path,
      random: yield* SecureRandom.SecureRandom,
      idAllocator: yield* IdAllocator.IdAllocatorV2,
      queryRunner: fake.runner,
    });
    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const threadId = ThreadId.make("thread:lesson-ultracode-live-effort");
      const running = yield* orchestrator.streamDomainEvents.pipe(
        Stream.filter(
          (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
        ),
        Stream.take(1),
        Stream.runDrain,
        Effect.forkScoped,
      );
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create:lesson-ultracode-live-effort"),
        threadId,
        projectId: ProjectId.make("project:lesson-ultracode"),
        title: "Lesson",
        lesson: { topic: "CW2", depth: "deep", purpose: "outcome" },
        modelSelection: { ...ultracode, options: [{ id: "effort", value: "high" }] },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: cwd,
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("send:lesson-ultracode-live-effort"),
        threadId,
        messageId: MessageId.make("message:lesson-ultracode-live-effort"),
        text: "Keep working.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* worker.drain();
      yield* Fiber.join(running);
      assert.deepEqual(fake.controller.flagSettingsWrites(), []);

      yield* orchestrator.dispatch({
        type: "thread.model-selection.set",
        commandId: CommandId.make("set:lesson-ultracode-live-effort"),
        threadId,
        modelSelection: { ...ultracode, options: [{ id: "effort", value: "ultracode" }] },
      });
      yield* worker.drain();

      assert.deepEqual(fake.controller.flagSettingsWrites(), [
        { effortLevel: "xhigh", fastMode: false, ultracode: false },
      ]);
      assert.strictEqual(fake.controller.interrupts(), 0);
    }).pipe(
      Effect.provide(
        ProviderReplayHarness.layerWithRegistry(
          { name: "lesson-ultracode-live-effort" },
          ProviderAdapterRegistry.layerSingle(claude),
          { runEffectWorker: false },
        ),
      ),
    );
  }).pipe(
    Effect.provide(
      Layer.mergeAll(IdAllocator.layer, McpProviderSessions.layer).pipe(
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  ),
);
