import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "@effect/vitest";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Testkit from "../../McpToolAccess.testkit.ts";
import { MessageToolkit } from "./tools.ts";
import * as MessageHandlers from "./handlers.ts";

const run = (messages: ReadonlyArray<unknown>) => {
  const threadId = ThreadId.make("message-handler-test");
  const shell = { ...Testkit.liveThreadShell(threadId), tags: ["lesson"] };
  const scope = {
    environmentId: EnvironmentId.make("message-handler-environment"),
    requestNamespace: "message-handler-session",
    thread: {
      threadId,
      providerSessionId: "message-handler-session",
      providerInstanceId: ProviderInstanceId.make("codex"),
    },
    client: undefined,
    capabilities: new Set(["orchestration" as const]),
    issuedAt: 0,
  } satisfies McpInvocationContext.McpInvocationScope;
  return Effect.gen(function* () {
    const toolkit = yield* MessageToolkit;
    return yield* toolkit
      .handle("send_to_user", { message: "The ratio is about 2.7, so cat ≈ 2.7 × dog." })
      .pipe(Stream.unwrap, Stream.runCollect);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        McpToolAccess.HandlersLayer.layer(MessageHandlers.layer),
        Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: () => Effect.succeed(shell),
          getProjectThreadRecords: () => Effect.succeed({ messages, turnItems: [] } as never),
        }),
      ),
    ),
  );
};

describe("send_to_user term meanings", () => {
  it.effect("adds built-in glosses to lesson text", () =>
    Effect.gen(function* () {
      const result = yield* run([]);
      expect(result.at(-1)?.result).toMatchObject({
        sentMessage: expect.stringContaining("≈ (about equal to)"),
      });
    }),
  );
});
