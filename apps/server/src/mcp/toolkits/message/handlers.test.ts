import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type Course } from "@t3tools/contracts/course";
import { AFTER_WHY_SENT } from "@t3tools/shared/quizCard";
import { SIDE_CHAT_AFTER_WORDS } from "../../../orchestration-v2/sideChat/sideChatText.ts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "@effect/vitest";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as CourseService from "../../../course/CourseService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Testkit from "../../McpToolAccess.testkit.ts";
import { MessageToolkit } from "./tools.ts";
import * as MessageHandlers from "./handlers.ts";

const run = (
  messages: ReadonlyArray<unknown>,
  options: {
    readonly lesson?: boolean;
    readonly sideChat?: boolean;
    readonly references?: boolean;
    readonly message?: string;
    readonly turnItems?: ReadonlyArray<unknown>;
  } = {},
) => {
  const threadId = ThreadId.make("message-handler-test");
  const lesson = options.lesson ?? true;
  const shell = {
    ...Testkit.liveThreadShell(threadId),
    tags: lesson ? ["lesson"] : [],
    ...(options.sideChat ? { sideChat: { lessonThreadId: ThreadId.make("lesson") } as never } : {}),
  };
  const course: Course = {
    id: "message-handler-course",
    kind: "ours",
    title: "Course",
    lessonThreadId: threadId,
    createdAt: "2026-01-01T00:00:00Z",
    units: [{ title: "First", hasText: true, prepared: { plan: false, quiz: false } }],
    prepThreadIds: [],
    position: { unit: 1, pset: 1, problem: 1 },
    problemSets: [
      {
        title: "Pset 1",
        hasSolution: false,
        ...(options.references
          ? { references: [{ label: "Published", url: "https://example.com" }] }
          : {}),
      },
    ],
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
      .handle("send_to_user", {
        message: options.message ?? "The ratio is about 2.7, so cat ≈ 2.7 × dog.",
      })
      .pipe(Stream.unwrap, Stream.runCollect);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        McpToolAccess.HandlersLayer.layer(MessageHandlers.layer),
        Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: () => Effect.succeed(shell),
          getProjectThreadRecords: () =>
            Effect.succeed({ messages, turnItems: options.turnItems ?? [] } as never),
        }),
        Layer.mock(CourseService.CourseService)({ get: () => Effect.succeed(course) }),
      ),
    ),
  );
};

describe("send_to_user after a card answer", () => {
  const answer = {
    id: "answer",
    role: "user",
    text: 'Number answer: "2 V", wrong.\n\n(card c-1)',
    createdAt: DateTime.makeUnsafe("2026-12-07T10:00:00Z"),
  };
  it.effect("gives the rest of the step only once the why is out", () =>
    Effect.gen(function* () {
      const first = yield* run([answer]);
      expect(first.at(-1)?.result).toMatchObject({ message: AFTER_WHY_SENT });
      const why = {
        id: "why",
        role: "assistant",
        text: "Current splits between the two paths.",
        createdAt: DateTime.makeUnsafe("2026-12-07T10:00:03Z"),
      };
      const later = yield* run([answer, why]);
      expect(later.at(-1)?.result).toMatchObject({
        message: "Shown to the user. Don't repeat it.",
      });
    }),
  );
});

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

describe("send_to_user published-reference guard", () => {
  const loading = "The grade is provisional. Reference still loading.";

  it.effect("refuses a stale loading verdict when the reference is saved", () =>
    Effect.gen(function* () {
      const result = yield* run([], { references: true, message: loading });
      expect(result.at(-1)?.result).toMatchObject({
        code: "invalid_request",
        message:
          "The lesson is on problem set 1, whose published reference is saved now, so this verdict is out of date. Call course_problems with the problem set this verdict grades, grade against its reference, then send the verdict again ending with its cite line.",
      });
    }),
  );

  it.effect("sends the marker when no reference is saved", () =>
    Effect.gen(function* () {
      const result = yield* run([], { message: loading });
      expect(result.at(-1)?.result).toMatchObject({
        sentMessage: expect.stringContaining("Reference still loading."),
      });
    }),
  );

  it.effect("sends text without the marker", () =>
    Effect.gen(function* () {
      const result = yield* run([], { references: true });
      expect(result.at(-1)?.result).toMatchObject({
        sentMessage: expect.stringContaining("ratio"),
      });
    }),
  );

  // Walk r25 phys: a verdict graded "against my own working" after the references were saved.
  it.effect("refuses a verdict graded against my own working, unless it cites", () =>
    Effect.gen(function* () {
      const ownWorking =
        "**Mostly right, but one part is wrong.** MIT doesn't publish a solution for this set, so I'm grading against my own working.";
      for (const message of [ownWorking, "**Correct.** Checked against my own working."])
        expect((yield* run([], { references: true, message })).at(-1)?.result).toEqual(
          expect.objectContaining({
            code: "invalid_request",
            message:
              "Problem set 1's published references are saved now, so this verdict needs them. Call course_problems with the problem set this verdict grades, check your grade against what it returns, then send the verdict again ending with its cite line.",
          }),
        );
      for (const message of [
        `${ownWorking} Checked against X.`,
        "Before the next card, check your own working on part (b).",
      ])
        expect((yield* run([], { references: true, message })).at(-1)?.result).toMatchObject({
          sentMessage: expect.stringContaining("own working"),
        });
    }),
  );

  it.effect("sends the marker from a non-lesson thread", () =>
    Effect.gen(function* () {
      const result = yield* run([], { lesson: false, references: true, message: loading });
      expect(result.at(-1)?.result).toMatchObject({ sentMessage: loading });
    }),
  );
});

describe("send_to_user in a side chat", () => {
  const question = {
    id: "question",
    role: "user",
    text: "draw that",
    createdAt: DateTime.makeUnsafe("2026-12-08T14:31:05Z"),
  };
  it.effect("asks for the picture only after the first words", () =>
    Effect.gen(function* () {
      const first = yield* run([question], { lesson: false, sideChat: true });
      expect(first.at(-1)?.result).toMatchObject({ message: SIDE_CHAT_AFTER_WORDS });
      const words = {
        id: "words",
        role: "assistant",
        text: "Think of the board as a thin sandwich.",
        createdAt: DateTime.makeUnsafe("2026-12-08T14:31:30Z"),
      };
      const later = yield* run([question, words], { lesson: false, sideChat: true });
      expect(later.at(-1)?.result).toMatchObject({
        message: "Shown to the user. Don't repeat it.",
      });
    }),
  );
});

describe("send_to_user unpaired $ and partial-read guards", () => {
  const unpaired = "Dividing each score by $T$ also divides their gap by $T`, and that is all.";

  it.effect("refuses an unpaired $ in a lesson or side chat, not elsewhere", () =>
    Effect.gen(function* () {
      for (const options of [{}, { lesson: false, sideChat: true }])
        expect((yield* run([], { ...options, message: unpaired })).at(-1)?.result).toMatchObject({
          code: "invalid_request",
          message: expect.stringContaining("unpaired $"),
        });
      const other = yield* run([], { lesson: false, message: "It costs $5." });
      expect(other.at(-1)?.result).toMatchObject({ sentMessage: "It costs $5." });
    }),
  );

  it.effect("refuses a never/nothing claim citing a file this thread read only in part", () =>
    Effect.gen(function* () {
      const message =
        "**Nothing in the gate reads the prompt.**\n\n*Sources: `validation/CHECKLIST.md` items 1-4.*";
      const read = (input: string) => ({ type: "command_execution", input });
      const partial = yield* run([], {
        message,
        turnItems: [read("sed -n 1,70p validation/CHECKLIST.md")],
      });
      expect(partial.at(-1)?.result).toMatchObject({
        code: "invalid_request",
        message: expect.stringContaining("read only part of it"),
      });
      const full = yield* run([], { message, turnItems: [read("cat validation/CHECKLIST.md")] });
      expect(full.at(-1)?.result).toMatchObject({
        sentMessage: expect.stringContaining("Nothing"),
      });
      // Claude's Read tool: a line range is a partial read, no range reads the whole file.
      const claudeRead = (input: object) => ({ type: "dynamic_tool", toolName: "Read", input });
      const file_path = "/w/validation/CHECKLIST.md";
      const ranged = yield* run([], {
        message,
        turnItems: [claudeRead({ file_path, offset: 1, limit: 70 })],
      });
      expect(ranged.at(-1)?.result).toMatchObject({ code: "invalid_request" });
      const whole = yield* run([], { message, turnItems: [claudeRead({ file_path })] });
      expect(whole.at(-1)?.result).toMatchObject({
        sentMessage: expect.stringContaining("Nothing"),
      });
    }),
  );
});
