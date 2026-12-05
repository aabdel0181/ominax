import { expect, it, vi } from "@effect/vitest";
import {
  type Course,
  type OrchestratorMcpCreateThreadsInput,
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as CourseService from "../../../course/CourseService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import * as CourseHandlers from "./handlers.ts";
import { CourseToolkit } from "./tools.ts";

it.effect("course_prepare from a lesson records its prep thread before creating it", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("lesson");
    const course: Course = {
      id: "test-course",
      kind: "ours",
      title: "Course",
      lessonThreadId: threadId,
      createdAt: "2026-01-01T00:00:00Z",
      units: [{ title: "First", hasText: true, prepared: { plan: false, quiz: false } }],
      prepThreadIds: [],
    };
    const recorded: Array<ThreadId> = [];
    const create = vi.fn(
      (scope: McpInvocationContext.McpInvocationScope, input: OrchestratorMcpCreateThreadsInput) =>
        Effect.sync(() => {
          expect(recorded).toEqual([
            OrchestratorMcpService.stableThreadId({
              scope,
              requestKey: input.clientRequestId!,
              index: 0,
            }),
          ]);
          return { threads: [] };
        }),
    );
    const dependencies = Layer.mergeAll(
      McpToolAccessTestkit.threadsLayerWithShell({ tags: ["lesson"] }),
      Layer.mock(CourseService.CourseService)({
        get: () => Effect.succeed(course),
        recordPrepThread: (_id, prepThreadId) =>
          Effect.sync(() => {
            recorded.push(prepThreadId);
            return course;
          }),
      }),
      Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({ createThreads: create }),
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
    const result = yield* Effect.gen(function* () {
      const toolkit = yield* CourseToolkit;
      return yield* toolkit
        .handle("course_prepare", { units: [1] })
        .pipe(Stream.unwrap, Stream.runCollect);
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(CourseHandlers.layer).pipe(
          Layer.provideMerge(dependencies),
        ),
      ),
    );
    expect(result.at(-1)?.result).toMatchObject({ started: true, units: [1] });
    expect(create).toHaveBeenCalledOnce();
  }),
);
