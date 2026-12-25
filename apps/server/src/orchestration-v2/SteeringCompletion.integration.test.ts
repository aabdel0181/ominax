import { assert, it } from "@effect/vitest";
import { ChatAttachmentId } from "@t3tools/contracts/chatAttachment";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  RUN_STOPPED_FOR_CARD_ANSWERS_REASON,
  type OrchestrationV2DomainEvent,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EventSink from "./EventSink.ts";
import * as ThreadCommandExecutor from "./ThreadCommandExecutor.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex");
const runSelection = {
  instanceId,
  model: "test-model",
  options: [{ id: "effort", value: "xhigh" }],
};
const otherInstanceId = ProviderInstanceId.make("codex-other");

const nextTurnSelectionHarness = Effect.fn("nextTurnSelectionHarness")(function* (
  name: string,
  steeringAcceptsAttachments = true,
) {
  const cwd = yield* checkpointWorkspace(name);
  const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterEvent>();
  const started: ProviderAdapter.ProviderAdapterTurnInput[] = [];
  const steered: string[] = [];
  const interrupted: ProviderTurnId[] = [];
  const capabilities = {
    ...CodexProviderCapabilities,
    turns: {
      ...CodexProviderCapabilities.turns,
      supportsActiveSteering: true,
      supportsSteeringByInterruptRestart: false,
      activeSteeringAcceptsAttachments: steeringAcceptsAttachments,
    },
  };
  const adapter: ProviderAdapter.ProviderAdapter["Service"] = {
    instanceId,
    driver,
    getCapabilities: () => Effect.succeed(capabilities),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
    openSession: (input) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const turnUpdated = (
          turn: ProviderAdapter.ProviderAdapterTurnInput,
          status: "running" | "interrupted",
        ) =>
          Queue.offer(events, {
            type: "provider_turn.updated",
            driver,
            providerTurn: {
              id: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
              providerThreadId: turn.providerThread.id,
              nodeId: turn.rootNodeId,
              runAttemptId: turn.attemptId,
              nativeTurnRef: {
                driver,
                nativeId: `native:${turn.attemptId}`,
                strength: "strong",
              },
              ordinal: turn.providerTurnOrdinal,
              status,
              startedAt: now,
              completedAt: status === "running" ? null : now,
            },
          });
        const startTurn = (turn: ProviderAdapter.ProviderAdapterTurnInput) =>
          Effect.gen(function* () {
            started.push(turn);
            yield* turnUpdated(turn, "running");
          });
        return {
          instanceId,
          driver,
          providerSessionId: input.providerSessionId,
          providerSession: {
            id: input.providerSessionId,
            driver,
            providerInstanceId: instanceId,
            status: "ready",
            cwd,
            model: runSelection.model,
            capabilities,
            createdAt: now,
            updatedAt: now,
            lastError: null,
          },
          events: Stream.fromQueue(events),
          ensureThread: ({ threadId }) =>
            Effect.succeed({
              id: ProviderThreadId.make(`provider-thread:${threadId}`),
              driver,
              providerInstanceId: instanceId,
              providerSessionId: input.providerSessionId,
              appThreadId: threadId,
              ownerNodeId: null,
              nativeThreadRef: { driver, nativeId: "native-thread", strength: "strong" },
              nativeConversationHeadRef: null,
              status: "idle",
              firstRunOrdinal: null,
              lastRunOrdinal: null,
              handoffIds: [],
              forkedFrom: null,
              createdAt: now,
              updatedAt: now,
            }),
          resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
          startTurn,
          compactThread: startTurn,
          steerTurn: (turn) =>
            Effect.sync(() => {
              steered.push(turn.message.text);
            }),
          interruptTurn: ({ providerTurnId }) =>
            Effect.sync(() => {
              interrupted.push(providerTurnId);
            }).pipe(
              Effect.andThen(
                Effect.forEach(
                  started.filter(
                    (turn) =>
                      ProviderTurnId.make(`provider-turn:${turn.attemptId}`) === providerTurnId,
                  ),
                  (turn) =>
                    turnUpdated(turn, "interrupted").pipe(
                      Effect.andThen(
                        Queue.offer(events, {
                          type: "turn.terminal",
                          driver,
                          providerThreadId: turn.providerThread.id,
                          providerTurnId,
                          runOrdinal: turn.runOrdinal,
                          status: "interrupted",
                          failure: null,
                          threadDisposition: "reusable",
                        }),
                      ),
                    ),
                  { discard: true },
                ),
              ),
            ),
          respondToRuntimeRequest: () => Effect.void,
          readThreadSnapshot: () => Effect.die("unused"),
          rollbackThread: () => Effect.die("unused"),
          forkThread: () => Effect.die("unused"),
        };
      }),
  };
  const layer = ProviderReplayHarness.layerWithRegistry(
    { name },
    // A second instance on the same driver, like claude-public-pool beside claudeAgent.
    ProviderAdapterRegistry.layerFromAdapters([
      adapter,
      { ...adapter, instanceId: otherInstanceId },
    ]),
    { runEffectWorker: false },
  );
  const startTurnWith = (text: string, untilRunning = true) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const threadId = ThreadId.make(`thread:${name}`);
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create"),
        threadId,
        projectId: ProjectId.make(`project:${name}`),
        title: "Steer with changed options",
        modelSelection: runSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: cwd,
        createdBy: "user",
        creationSource: "web",
      });
      const running = yield* orchestrator.streamDomainEvents.pipe(
        Stream.filter(
          (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
        ),
        Stream.take(1),
        Stream.runDrain,
        Effect.forkScoped,
      );
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("first"),
        threadId,
        messageId: MessageId.make("message:first"),
        text,
        attachments: [],
        modelSelection: runSelection,
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      if (!untilRunning) return threadId;
      yield* worker.drain();
      yield* Fiber.join(running);
      // Ingestion checks turn ownership under this lock after committing the running turn.
      yield* (yield* ThreadCommandExecutor.ThreadCommandExecutor).withLock(threadId, Effect.void);
      return threadId;
    });
  const startFirstTurn = startTurnWith("first");
  return { started, steered, interrupted, layer, startFirstTurn, startTurnWith };
});

// APP-79: a steer that needed a restart the provider can't do was refused instead of queued.
it.effect("queues a steer that needs an unsupported restart until the turn ends", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { started, steered, interrupted, layer, startFirstTurn } =
        yield* nextTurnSelectionHarness("steering-restart-queues", false);
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const threadId = yield* startFirstTurn;
        const messageId = MessageId.make("message:restart-steer");
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("restart-steer"),
          threadId,
          messageId,
          text: "look at this",
          attachments: [
            {
              type: "image",
              id: ChatAttachmentId.make("restart-steer"),
              name: "screenshot.png",
              mimeType: "image/png",
              sizeBytes: 4,
            },
          ],
          modelSelection: runSelection,
          dispatchMode: { type: "start_immediately" },
          deliveryIntent: "steer",
          createdBy: "user",
          creationSource: "web",
        });
        yield* worker.drain();

        const held = yield* orchestrator.getThreadProjection(threadId);
        assert.deepEqual(steered, []);
        assert.deepEqual(interrupted, []);
        assert.equal(started.length, 1);
        assert.equal(held.runs.find((run) => run.userMessageId === messageId)?.status, "queued");
      }).pipe(Effect.provide(layer));
    }),
  ),
);

// APP-88: med's send mid-reply named another instance (claude-public-pool → claudeAgent) and was refused.
it.effect("queues a steer that names another provider instance until the turn ends", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { started, steered, interrupted, layer, startFirstTurn } =
        yield* nextTurnSelectionHarness("steering-other-instance-queues");
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const threadId = yield* startFirstTurn;
        const messageId = MessageId.make("message:other-instance-steer");
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("other-instance-steer"),
          threadId,
          messageId,
          text: "and also this",
          attachments: [],
          modelSelection: { ...runSelection, instanceId: otherInstanceId },
          dispatchMode: { type: "start_immediately" },
          deliveryIntent: "steer",
          createdBy: "user",
          creationSource: "web",
        });
        yield* worker.drain();

        const held = yield* orchestrator.getThreadProjection(threadId);
        assert.deepEqual(steered, []);
        assert.deepEqual(interrupted, []);
        assert.equal(started.length, 1);
        assert.equal(held.runs.find((run) => run.userMessageId === messageId)?.status, "queued");
      }).pipe(Effect.provide(layer));
    }),
  ),
);

it.effect("tells the provider that a card-graded answer's grade is already on the card", () =>
  Effect.gen(function* () {
    const { started, steered, layer, startFirstTurn } =
      yield* nextTurnSelectionHarness("card-grade-note");
    const answer = (volts: string) =>
      `Number answer: "${volts} V", wrong. My thinking: a guess\n\n(card card-1)`;
    const noted = (volts: string) =>
      `Number answer: "${volts} V", wrong. The card already shows the learner this grade, the right answer and its explanation; don't repeat them, now or later. If their thinking holds something the card doesn't answer (a slip, a wrong claim, a question), answer just that first: before any other tool call, send just that in a line or two with send_to_user. Until it is sent, think only about those lines, not about earlier turns, a picture, a card or the next step; plan those after it is sent. Otherwise send no why. When you post the next card, first teach its step in words the learner sees, sent with send_to_user before any picture or the card. Until those words are sent, think only about them, not about a picture's layout or the card; plan those after. Your thinking never reaches the learner, and a picture's labels don't teach on their own. My thinking: a guess\n\n(card card-1)`;
    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const threadId = yield* startFirstTurn;
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("steer"),
        threadId,
        messageId: MessageId.make("message:steer"),
        text: answer("6"),
        attachments: [],
        modelSelection: runSelection,
        dispatchMode: { type: "start_immediately" },
        deliveryIntent: "auto",
        createdBy: "user",
        creationSource: "web",
      });
      yield* worker.drain();
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("restart"),
        threadId,
        messageId: MessageId.make("message:restart"),
        text: answer("3"),
        attachments: [],
        modelSelection: runSelection,
        dispatchMode: { type: "restart_active", targetRunId: started[0]!.runId },
        createdBy: "user",
        creationSource: "web",
      });
      yield* worker.drain();

      assert.deepEqual(steered, [noted("6")]);
      assert.equal(started.at(-1)?.message.text, noted("3"));
    }).pipe(Effect.provide(layer));
  }),
);

// regression: APP-203 the tutor asked for an opening answer that already sat in the queue
it.effect.each([true, false])(
  "a card answer restarts the reply to a card posted beside it (provider started: %s)",
  (providerStarted) =>
    Effect.gen(function* () {
      const { started, steered, interrupted, layer, startTurnWith } =
        yield* nextTurnSelectionHarness(`card-answers-${providerStarted}`);
      const answer = (card: string) => `I don't know.\n\n(card ${card})`;
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const threadId = yield* startTurnWith(answer("card-check"), providerStarted);
        const now = yield* DateTime.now;
        const posted = (card: string, run: string): OrchestrationV2DomainEvent => ({
          id: EventId.make(`event:${card}`),
          type: "message.updated",
          threadId,
          runId: RunId.make(run),
          occurredAt: now,
          payload: {
            id: MessageId.make(`${card}:reply`),
            threadId,
            runId: RunId.make(run),
            nodeId: null,
            role: "assistant",
            text: "A quick check before we start.",
            attachments: [],
            streaming: false,
            createdBy: "agent",
            creationSource: "provider",
            createdAt: now,
            updatedAt: now,
          },
        });
        yield* (yield* EventSink.EventSinkV2).write({
          events: [
            posted("card-check", "run:opening"),
            posted("card-goal", "run:opening"),
            posted("card-third", "run:opening"),
            posted("card-later", "run:later"),
          ],
        });
        const send = (card: string) =>
          orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(card),
            threadId,
            messageId: MessageId.make(`message:${card}`),
            text: answer(card),
            attachments: [],
            modelSelection: runSelection,
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "web",
          });
        yield* send("card-later");
        yield* send("card-goal");
        // Sent while the first run is still stopping: card-goal's run already carries its answer.
        yield* send("card-third");
        yield* worker.drain();

        const { runs, turnItems } = yield* orchestrator.getThreadProjection(threadId);
        assert.deepEqual(
          {
            steered,
            interrupted: interrupted.length,
            // regression: APP-214b the rerun sent only the second answer; the first reached the
            // provider only as interrupted history, which the tutor read as withdrawn
            started: started.map((turn) =>
              turn.message.text
                .split("User message:\n")
                .at(-1)
                ?.match(/\(card [^)]+\)/gu),
            ),
            queued: runs.filter((run) => run.status === "queued").map((run) => run.userMessageId),
            carriers: runs.flatMap((run) =>
              run.carriesCardAnswerOfRunId === undefined ? [] : [run.userMessageId],
            ),
            // Clients hide this stop by its reason.
            stopReasons: turnItems.flatMap((item) =>
              item.type === "run_interrupt_result" ? [item.message] : [],
            ),
          },
          {
            steered: [],
            interrupted: providerStarted ? 1 : 0,
            // Started: the first run was still stopping, so card-third waits its turn.
            // Not started: card-goal's run hadn't started either, so card-third carries both.
            ...(providerStarted
              ? {
                  started: [["(card card-check)"], ["(card card-check)", "(card card-goal)"]],
                  queued: ["message:card-later", "message:card-third"].map((id) =>
                    MessageId.make(id),
                  ),
                  carriers: [MessageId.make("message:card-goal")],
                  stopReasons: [RUN_STOPPED_FOR_CARD_ANSWERS_REASON],
                }
              : {
                  started: [["(card card-check)", "(card card-goal)", "(card card-third)"]],
                  queued: [MessageId.make("message:card-later")],
                  carriers: ["message:card-goal", "message:card-third"].map((id) =>
                    MessageId.make(id),
                  ),
                  stopReasons: [
                    RUN_STOPPED_FOR_CARD_ANSWERS_REASON,
                    RUN_STOPPED_FOR_CARD_ANSWERS_REASON,
                  ],
                }),
          },
        );
      }).pipe(Effect.provide(layer));
    }),
);
