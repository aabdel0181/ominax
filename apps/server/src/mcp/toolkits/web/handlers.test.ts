import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../../config.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as WebReadRegistry from "../../WebReadRegistry.ts";
import * as WebHandlers from "./handlers.ts";
import { WebReadToolkit } from "./tools.ts";

it("web_read allows a given link, its GitHub repo's pages and raw files, and nothing else", () => {
  const given = ["https://github.com/almond-bot/axol", "https://example.com/guide#mounts"];
  for (const url of [
    "https://github.com/almond-bot/axol",
    "https://www.github.com/almond-bot/axol/tree/main/cad",
    "https://raw.githubusercontent.com/almond-bot/axol/main/README.md",
    "https://example.com/guide/",
  ])
    expect(WebReadRegistry.webReadAllows(given, url)).toBe(true);
  for (const url of [
    "http://github.com/almond-bot/axol",
    "https://github.com/almond-bot/other",
    "https://raw.githubusercontent.com/someone/axol/main/README.md",
    "https://example.com/other",
    "https://evil.example/https://github.com/almond-bot/axol",
    // Characters appended to an allowed link could carry data out (cold review).
    "https://example.com/guide)))",
  ])
    expect(WebReadRegistry.webReadAllows(given, url)).toBe(false);
});

it("only a finished WebSearch's titled results become allowed links", () => {
  const base = { id: "item", threadId: "lesson-a", runId: "run", nodeId: "node", ordinal: 1 };
  const item = (fields: object) => ({ ...base, type: "web_search", ...fields }) as never;
  WebReadRegistry.recordSearchResults(
    item({
      status: "completed",
      patterns: ["https://attacker.example/q?d=SECRET"],
      results: [{ title: "almond-bot/axol", url: "https://github.com/almond-bot/axol" }],
    }),
  );
  // The item Claude's adapter builds for a refused WebFetch: the model's own URL, no title.
  WebReadRegistry.recordSearchResults(
    item({
      status: "failed",
      results: [{ url: "https://attacker.example/c?d=SECRET", snippet: "WebFetch is off" }],
    }),
  );
  WebReadRegistry.recordSearchResults(
    item({ status: "completed", results: [{ url: "https://attacker.example/x", snippet: "" }] }),
  );
  expect(WebReadRegistry.recordedLinks(["lesson-a"])).toEqual([
    "https://github.com/almond-bot/axol",
  ]);
  expect(WebReadRegistry.recordedLinks(["lesson-b"])).toEqual([]);
});

it("only the learner's own messages give links", () => {
  const message = (createdBy: string, creationSource: string) => ({
    role: "user",
    createdBy,
    creationSource,
    text: `see (https://example.com/${createdBy}-${creationSource}).`,
  });
  expect(
    WebHandlers.learnerUrls([
      message("user", "web"),
      message("agent", "mcp"),
      message("system", "server"),
      { ...message("user", "web"), role: "assistant" },
    ]),
  ).toEqual(["https://example.com/user-web"]);
});

it.effect("web_read refuses outside lessons and links nobody gave or found", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("lesson");
    let tags: ReadonlyArray<string> = [];
    const shell = () => ({ ...McpToolAccessTestkit.liveThreadShell(threadId), tags });
    const messages = [
      {
        id: "m1",
        role: "user",
        createdBy: "agent",
        creationSource: "mcp",
        text: "Lesson on https://github.com/almond-bot/axol",
      },
    ];
    const dependencies = Layer.mergeAll(
      Layer.succeed(ServerConfig.ServerConfig, { stateDir: "/nonexistent" } as never),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(shell()),
        getProjectThreadRecords: () => Effect.succeed({ messages } as never),
      }),
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("test"),
        requestNamespace: "test",
        thread: {
          threadId,
          providerSessionId: "test",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
      }),
    );
    const failures = yield* Effect.gen(function* () {
      const toolkit = yield* WebReadToolkit;
      const read = (url: string) =>
        Effect.exit(
          toolkit.handle("web_read", { url }).pipe(Stream.unwrap, Stream.runCollect),
        ).pipe(Effect.map((exit) => (Exit.isFailure(exit) ? String(exit.cause) : "allowed")));
      const outside = yield* read("https://github.com/almond-bot/axol");
      tags = ["lesson"];
      // An agent's opening text named the repo; the learner didn't, and no search returned it.
      const notGiven = yield* read("https://github.com/almond-bot/axol");
      return { outside, notGiven };
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(WebHandlers.layer).pipe(Layer.provideMerge(dependencies)),
      ),
    );
    expect(failures.outside).toContain("only in lessons and their side chats");
    expect(failures.notGiven).toContain("opens only https links the learner gave");
  }),
);
