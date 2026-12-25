import { assert, it } from "@effect/vitest";
import { CommandId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";

import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make(driver);
const adapter: ProviderAdapter.ProviderAdapter["Service"] = {
  instanceId,
  driver,
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
  openSession: () => Effect.die("No turn runs in this test"),
};
const layer = ProviderReplayHarness.layerWithRegistry(
  { name: "side-chat-in-side-chat" },
  ProviderAdapterRegistry.layerFromAdapters([adapter]),
  { runEffectWorker: false },
);

it.effect("a T3 Learn side chat does not open inside an upstream side chat", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const parentId = ThreadId.make("side-chat-parent");
    const sideChatId = ThreadId.make("side-chat-child");
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("side-chat-parent-create"),
      threadId: parentId,
      projectId: ProjectId.make("side-chat-project"),
      title: "Side chat parent",
      modelSelection: { instanceId, model: "test-model" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    yield* orchestrator.dispatch({
      type: "thread.fork",
      commandId: CommandId.make("side-chat-fork"),
      sourceThreadId: parentId,
      targetThreadId: sideChatId,
      sourcePoint: { type: "latest_stable" },
      sideChat: true,
      createdBy: "user",
      creationSource: "web",
    });
    assert.isTrue((yield* orchestrator.getThreadProjection(sideChatId)).thread.lineage.sideChat);

    const refused = yield* orchestrator
      .dispatch({
        type: "thread.side_chat.open",
        commandId: CommandId.make("side-chat-lesson-side-chat"),
        threadId: ThreadId.make("side-chat-lesson-side-chat"),
        anchorThreadId: sideChatId,
        anchor: {
          threadId: sideChatId,
          messageId: MessageId.make("side-chat-reply"),
          start: 0,
          end: 4,
          prefix: "",
          suffix: "",
        },
        excerpt: "main",
        createdBy: "user",
        creationSource: "web",
      })
      .pipe(Effect.flip);
    assert.equal(refused._tag, "OrchestratorDispatchError");
    assert.include(String(refused.cause), "A side chat cannot start another side chat.");
  }).pipe(Effect.provide(layer)),
);
