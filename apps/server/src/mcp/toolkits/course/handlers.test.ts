import { expect, it, vi } from "@effect/vitest";
import {
  type Course,
  type OrchestratorMcpCreateThreadsInput,
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as NodeServices from "@effect/platform-node/NodeServices";

import * as CourseService from "../../../course/CourseService.ts";
import * as KnowledgeMap from "../../../knowledgeMap.ts";
import * as ServerConfig from "../../../config.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import * as ProcessRunner from "../../../processRunner.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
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

it.effect("course progress asks before skipping taught units", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("lesson");
    const courseUnits = ["One", "Two", "Three", "Four"].map((title) => ({
      title,
      hasText: false,
      prepared: { plan: false, quiz: false },
    }));
    let course: Course = {
      id: "test-course",
      kind: "ours",
      title: "Course",
      lessonThreadId: threadId,
      createdAt: "2026-01-01T00:00:00Z",
      units: courseUnits,
      position: { unit: 1 },
      prepThreadIds: [],
    };
    const update = vi.fn((input: { position?: { unit: number } }) =>
      Effect.sync(() => {
        course = {
          ...course,
          ...(input.position === undefined ? {} : { position: input.position }),
        };
        return course;
      }),
    );
    const learner = (text: string) => ({
      id: `message-${text.slice(0, 4)}`,
      role: "user",
      text,
      creationSource: "user",
      createdAt: DateTime.makeUnsafe("2026-01-01T00:00:01Z"),
    });
    let messages = [learner("The answer\n\n(card card-1)")];
    let cardQuestion = "What is position?";
    const cardItem = {
      type: "dynamic_tool",
      toolName: "question_card",
      get output() {
        return { questionCard: { question: cardQuestion } };
      },
    };
    const shell = McpToolAccessTestkit.liveThreadShell(threadId);
    const dependencies = Layer.mergeAll(
      Layer.mock(CourseService.CourseService)({
        get: () => Effect.succeed(course),
        update,
        readUnit: ({ unit }: { unit: number }) =>
          Effect.succeed({ course, unit: course.units[unit - 1]!, index: unit - 1, text: "text" }),
        cachedConcepts: Effect.succeed([]),
      }),
      Layer.mock(ProcessRunner.ProcessRunner)({}),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(shell),
        getProjectThreadRecords: () => Effect.succeed({ messages, turnItems: [] } as never),
        getTurnItem: () => Effect.succeed({ item: cardItem } as never),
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
    const result = yield* Effect.gen(function* () {
      const toolkit = yield* CourseToolkit;
      const invoke = (name: "course_read" | "course_update", input: object) =>
        toolkit.handle(name, input as never).pipe(Stream.unwrap, Stream.runCollect);
      const blocked = yield* Effect.exit(invoke("course_update", { position: { unit: 4 } }));
      expect(Exit.isFailure(blocked) && String(blocked.cause)).toContain("units 2–3");
      const readAhead = yield* invoke("course_read", { unit: 4 });
      expect(readAhead.at(-1)?.result).toMatchObject({
        unit: "4. Four",
        message: expect.stringContaining("Read only"),
      });
      expect(update).not.toHaveBeenCalled();
      messages = [learner("Unit 4, I know the rest\n\n(card card-1)")];
      const named = yield* invoke("course_update", { position: { unit: 4 } });
      expect(named.at(-1)?.result).toMatchObject({ position: { unit: 4 } });
      course = { ...course, position: { unit: 1 } };
      cardQuestion = "Skip units 2–3 (1D position)? Reply skip or keep.";
      messages = [learner("keep\n\n(card card-1)")];
      const allowedCard = yield* invoke("course_update", { position: { unit: 4 } });
      expect(allowedCard.at(-1)?.result).toMatchObject({ position: { unit: 4 } });
      course = { ...course, position: { unit: 1 } };
      messages = [learner("I know units 2 and 3; skip ahead")];
      const allowedTyped = yield* invoke("course_update", { position: { unit: 4 } });
      expect(allowedTyped.at(-1)?.result).toMatchObject({ position: { unit: 4 } });
      // Walk r26 phys: reading a later unit for a problem's method dropped the set from the saved spot.
      const inSet = { unit: 1, pset: 1, problem: "2a" };
      course = { ...course, position: inSet };
      const lookAhead = yield* invoke("course_read", { unit: 4 });
      expect(lookAhead.at(-1)?.result).toMatchObject({
        position: inSet,
        message: expect.stringContaining("problem set 1"),
      });
      const next = yield* invoke("course_read", { unit: 2 });
      expect(next.at(-1)?.result).toHaveProperty("position.unit", 2);
      return update;
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(CourseHandlers.layer).pipe(
          Layer.provideMerge(dependencies),
        ),
      ),
    );
    expect(result).toHaveBeenCalledTimes(4);
  }),
);

it.effect("a lesson plan is numbered by unit and section and shows the learner's place", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("lesson");
    let course: Course | undefined;
    const dependencies = Layer.mergeAll(
      Layer.mock(CourseService.CourseService)({
        add: (input) =>
          Effect.sync(() => {
            course = {
              id: "plan",
              kind: "ours",
              title: "title" in input ? input.title : "",
              lessonThreadId: threadId,
              createdAt: "2026-01-01T00:00:00Z",
              units: ("units" in input ? input.units : []).map((unit) => ({
                ...(typeof unit === "string" ? { title: unit } : unit),
                hasText: false,
                prepared: { plan: false, quiz: false },
              })),
              prepThreadIds: [],
            };
            return course;
          }),
        update: ({ position }) =>
          Effect.sync(() => (course = { ...course!, ...(position ? { position } : {}) })),
        get: () => Effect.sync(() => course!),
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(McpToolAccessTestkit.liveThreadShell(threadId)),
        getProjectThreadRecords: () => Effect.succeed({ messages: [], turnItems: [] } as never),
      }),
      // course_add's source path needs these; an own course never reaches them.
      NodeServices.layer,
      Layer.mock(ProcessRunner.ProcessRunner)({}),
      Layer.succeed(ServerConfig.ServerConfig, {} as never),
      Layer.mock(ServerSettings.ServerSettingsService)({}),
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
    const [added, long] = yield* Effect.gen(function* () {
      const toolkit = yield* CourseToolkit;
      const invoke = (name: "course_add" | "course_update", input: object) =>
        toolkit.handle(name, input as never).pipe(Stream.unwrap, Stream.runCollect);
      const plan = [
        {
          unit: "Frames",
          sections: [
            { title: "1.1 Where a point is", needs: [] },
            { title: "Poses", needs: [] },
          ],
        },
        { unit: "Unit 2: Chaining", sections: [{ title: "Base to camera", needs: [] }] },
      ];
      const added = yield* invoke("course_add", { title: "Robotics", plan });
      const lectures = Array.from({ length: 60 }, (_, index) => `Lecture ${index + 1}`);
      yield* invoke("course_add", { title: "Talks", units: lectures });
      const long = yield* invoke("course_update", { position: { unit: 30 } });
      return [added.at(-1)?.result, long.at(-1)?.result] as const;
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(CourseHandlers.layer).pipe(
          Layer.provideMerge(dependencies),
        ),
      ),
    );
    // med (2026-12-10): units with numbered sections, so notes can be headed 1.1, 1.2, 2.1.
    expect((added as { lessonPlan: string }).lessonPlan).toBe(
      "**Lesson plan: Robotics** (you are on 1.1)\n\n**Unit 1: Frames**\n\n- **1.1 Where a point is** ← you are here\n- 1.2 Poses\n\n**Unit 2: Chaining**\n\n- 2.1 Base to camera",
    );
    // Every lecture of a caption-less YouTube course is a unit; the plan shows 40 near the learner.
    const longPlan = (long as { lessonPlan: string }).lessonPlan.split("\n");
    expect(longPlan.slice(2, 4)).toEqual(["- …20 earlier", "- 21. Lecture 21"]);
    expect(longPlan).toContain("- **30. Lecture 30** ← you are here");
    expect(longPlan.length).toBe(43);
  }),
);

it("a lesson plan's needs must come earlier or be known", () => {
  const section = (title: string, needs: ReadonlyArray<string> = []) => ({
    title,
    section: "The maths",
    needs,
  });
  const ok = CourseHandlers.planNeeds(
    [
      section("Vectors: arrows"),
      section("Rotation", ["vectors", "Radians"]),
      section("Transforms", ["1.2"]),
    ],
    ["Radians"],
  );
  expect(ok).toEqual({ needs: [[], [1], [2]], problems: [] });
  const bad = CourseHandlers.planNeeds(
    [section("Transforms", ["Rotation"]), section("Rotation", ["Matrices"]), section("Radians")],
    ["Radians"],
  );
  expect(bad.problems).toEqual([
    '1.3 "radians" is already known; drop it and name it in needs',
    "1.1 needs 1.2, which isn't before it; put each section after what it needs",
    '1.2 needs "Matrices", which isn\'t a section, a What you know topic or a known idea; add a section that teaches it before 1.2',
  ]);
});

it.effect("a lesson plan moves on only after a passed card in the section it leaves", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("lesson");
    let course: Course = {
      id: "plan",
      kind: "ours",
      title: "Robotics",
      lessonThreadId: threadId,
      createdAt: "2026-01-01T00:00:00Z",
      units: [
        {
          title: "Vectors",
          section: "Maths",
          needs: [],
          hasText: false,
          prepared: { plan: false, quiz: false },
        },
        {
          title: "Transforms",
          section: "Robot",
          needs: [1],
          hasText: false,
          prepared: { plan: false, quiz: false },
        },
      ],
      position: { unit: 1, since: "2026-01-01T00:00:10Z" },
      taught: [],
      prepThreadIds: [],
    };
    const answer = (second: number, text: string) => ({
      id: `answer-${second}`,
      role: "user",
      text: `${text}\n\n(card card-${second})`,
      creationSource: "user",
      createdAt: DateTime.makeUnsafe(`2026-01-01T00:00:${String(second).padStart(2, "0")}Z`),
    });
    const saved: Array<[string, string]> = [];
    let messages = [answer(5, 'Number answer: "3 cm", right.')];
    const dependencies = Layer.mergeAll(
      Layer.mock(CourseService.CourseService)({
        get: () => Effect.sync(() => course),
        update: ({ position, taught }) =>
          Effect.sync(
            () =>
              (course = {
                ...course,
                ...(position ? { position } : {}),
                ...(taught ? { taught } : {}),
              }),
          ),
      }),
      Layer.mock(KnowledgeMap.KnowledgeMap)({
        practise: (input) =>
          Effect.sync(() => {
            saved.push([input.topic, input.status]);
            return { ...input, buildsOn: [], doneAt: "" };
          }),
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(McpToolAccessTestkit.liveThreadShell(threadId)),
        getProjectThreadRecords: () => Effect.sync(() => ({ messages, turnItems: [] }) as never),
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
    yield* Effect.gen(function* () {
      const toolkit = yield* CourseToolkit;
      const move = (unit: number) =>
        Effect.exit(
          toolkit
            .handle("course_update", { position: { unit } } as never)
            .pipe(Stream.unwrap, Stream.runCollect),
        );
      // An answer from before the position reached unit 1 doesn't count toward it.
      const early = yield* move(2);
      expect(Exit.isFailure(early) && String(early.cause)).toContain("Teach 1.1 Vectors from zero");
      expect(course.position?.unit).toBe(1);
      messages = [...messages, answer(20, "I don't know.")];
      expect(Exit.isFailure(yield* move(2))).toBe(true);
      messages = [...messages, answer(30, 'Quiz answer: "Along x", right.')];
      expect(Exit.isSuccess(yield* move(2))).toBe(true);
      expect(course.taught).toEqual([1]);
      expect(course.position?.unit).toBe(2);
      expect(saved).toEqual([["Vectors", "practised"]]);
      // Going back after a pass in 2.1 still ticks it.
      const reached = DateTime.toEpochMillis(DateTime.makeUnsafe(course.position!.since!));
      messages = [
        ...messages,
        {
          ...answer(59, 'Quiz answer: "4x4", right.'),
          createdAt: DateTime.makeUnsafe(reached + 1000),
        },
      ];
      expect(Exit.isSuccess(yield* move(1))).toBe(true);
      expect(course.taught).toEqual([1, 2]);
      expect(course.position?.since).not.toBe("2026-01-01T00:00:10Z");
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(CourseHandlers.layer).pipe(
          Layer.provideMerge(dependencies),
        ),
      ),
    );
  }),
);
