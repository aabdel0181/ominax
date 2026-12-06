import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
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

const at = (second: number, role: string, text: string) => ({
  id: `${role}-${second}`,
  role,
  text,
  createdAt: DateTime.makeUnsafe(Date.UTC(2026, 10, 8, 16, 52, second)),
});

const run = (messages: ReadonlyArray<unknown>, lesson = true) => {
  const threadId = ThreadId.make("message-handler-test");
  const shell = {
    ...Testkit.liveThreadShell(threadId),
    ...(lesson ? { tags: ["lesson"] } : {}),
  };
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
      .handle("send_to_user", { message: "Right. Friction points uphill." })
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

describe("send_to_user grade dedupe", () => {
  it.effect("strips the first grade after a graded card answer", () =>
    Effect.gen(function* () {
      const result = yield* run([at(26, "user", 'Number answer: "3", right.\n\n(card card-1)')]);
      expect(result.at(-1)?.result).toMatchObject({ sentMessage: "Friction points uphill." });
    }),
  );

  it.effect("leaves later text, free-text answers, and non-lessons unchanged", () =>
    Effect.gen(function* () {
      const shown = yield* run([
        at(26, "user", 'Number answer: "3", right.\n\n(card card-1)'),
        at(30, "assistant", "The direction follows the opposing motion."),
      ]);
      expect(shown.at(-1)?.result).toMatchObject({
        sentMessage: "Right. Friction points uphill.",
      });

      const freeText = yield* run([at(26, "user", "Friction points uphill.\n\n(card card-1)")]);
      expect(freeText.at(-1)?.result).toMatchObject({
        sentMessage: "Right. Friction points uphill.",
      });

      const nonLesson = yield* run(
        [at(26, "user", 'Number answer: "3", right.\n\n(card card-1)')],
        false,
      );
      expect(nonLesson.at(-1)?.result).toMatchObject({
        sentMessage: "Right. Friction points uphill.",
      });
    }),
  );
});
