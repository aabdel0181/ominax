import { EnvironmentId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as Layer from "effect/Layer";
import * as Exit from "effect/Exit";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import * as HtmlRender from "../../../htmlRender/HtmlRender.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Testkit from "../../McpToolAccess.testkit.ts";
import { HtmlPreviewToolkit } from "./tools.ts";
import * as Handlers from "./handlers.ts";

const threadId = ThreadId.make("html-lesson-test");
const runId = RunId.make("html-lesson-run");

const run = (
  turnItems: ReadonlyArray<unknown>,
  messages = [
    {
      id: "teaching",
      role: "assistant",
      text: "A visible explanation comes first.",
      createdAt: DateTime.makeUnsafe("2026-01-01T00:00:01Z"),
    },
  ],
) => {
  const shell = {
    ...Testkit.liveThreadShell(threadId, { activeRunId: runId }),
    tags: ["lesson"],
  };
  const scope = {
    environmentId: EnvironmentId.make("html-lesson-environment"),
    requestNamespace: "html-lesson-session",
    thread: {
      threadId,
      providerSessionId: "html-lesson-session",
      providerInstanceId: ProviderInstanceId.make("codex"),
    },
    client: undefined,
    capabilities: new Set(["orchestration" as const]),
    issuedAt: 0,
  } satisfies McpInvocationContext.McpInvocationScope;
  const input = { html: "<p>picture</p>" };
  return Effect.gen(function* () {
    const toolkit = yield* HtmlPreviewToolkit;
    return yield* toolkit
      .handle("html_preview", input)
      .pipe(Stream.unwrap, Stream.runCollect, Effect.exit);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        McpToolAccess.HandlersLayer.layer(Handlers.layerPreview),
        Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
        Layer.succeed(HtmlRender.HtmlRender, {
          prepare: () => Effect.die("unused"),
          publish: () => Effect.die("unused"),
          readPublished: () => Effect.die("unused"),
          readPublishedText: () => Effect.die("unused"),
          preview: () =>
            Effect.succeed({
              png: "png",
              width: 728,
              contentHeight: 100,
              capturedHeight: 100,
              consoleMessages: [],
            }),
        } as never),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: () => Effect.succeed(shell),
          getProjectThreadRecords: () => Effect.succeed({ messages, turnItems } as never),
        }),
      ),
    ),
  );
};

it.effect("refuses a lesson preview before visible text, after reading again", () =>
  Effect.gen(function* () {
    const fiber = yield* run([], []).pipe(Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust("1 second");
    const result = yield* Fiber.join(fiber);
    expect(Exit.isFailure(result) && result.cause).toBeTruthy();
    if (Exit.isFailure(result))
      expect(String(result.cause)).toContain("Post your teaching text first");
  }),
);

it.effect("refuses the third lesson preview in one run", () =>
  Effect.gen(function* () {
    const previews = [0, 1, 2].map((ordinal) => ({
      type: "dynamic_tool",
      id: `preview-${ordinal}`,
      runId,
      toolName: "html_preview",
      status: "completed",
    }));
    const result = yield* run(previews);
    expect(Exit.isFailure(result) && result.cause).toBeTruthy();
    if (Exit.isFailure(result))
      expect(String(result.cause)).toContain(
        "You have used two previews; render with html_render now.",
      );
  }),
);
