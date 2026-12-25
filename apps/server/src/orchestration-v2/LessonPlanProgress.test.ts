import { type Course } from "@t3tools/contracts/course";
import { type KnowledgeMapEntry } from "@t3tools/contracts/knowledgeMap";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as CourseService from "../course/CourseService.ts";
import * as KnowledgeMap from "../knowledgeMap.ts";
import { progressFromAnswer } from "./LessonPlanProgress.ts";

it.effect("a plan section is saved the moment its card is answered, last section too", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("lesson");
    const section = (title: string, needs: ReadonlyArray<number>) => ({
      title,
      section: "Maths",
      needs,
      hasText: false,
      prepared: { plan: false, quiz: false },
    });
    // On the plan's last section, which no later move would ever save.
    const course: Course = {
      id: "plan",
      kind: "ours",
      title: "Robotics",
      lessonThreadId: threadId,
      createdAt: "2026-01-01T00:00:00Z",
      units: [section("Vectors: arrows", []), section("Rotation: turning a vector", [1])],
      position: { unit: 2 },
      prepThreadIds: [],
    };
    const entries: Array<KnowledgeMapEntry> = [];
    const layer = Layer.mergeAll(
      Layer.mock(CourseService.CourseService)({ get: () => Effect.succeed(course) }),
      Layer.mock(KnowledgeMap.KnowledgeMap)({
        list: Effect.succeed(entries),
        practise: (input) =>
          Effect.sync(() => {
            const entry = { ...input, buildsOn: [], doneAt: "" };
            entries.splice(0, entries.length, entry);
            return entry;
          }),
      }),
    );
    const answer = (text: string) =>
      progressFromAnswer(threadId, {
        role: "user",
        creationSource: "web",
        text: `${text}\n\n(card card-1)`,
      }).pipe(Effect.provide(layer));
    // A miss never shakes an explain-back, here from another lesson.
    const explained = {
      topic: "Rotation",
      explanation: "own words",
      buildsOn: [],
      doneAt: "",
      threadId: ThreadId.make("other"),
    };
    entries.push(explained);
    yield* answer('Number answer: "3", wrong.');
    expect(entries).toEqual([explained]);
    entries.length = 0;
    // A first miss saves nothing: the section isn't known yet.
    yield* answer('Number answer: "3", wrong.');
    expect(entries).toEqual([]);
    yield* answer('Number answer: "4", right.');
    expect(entries.map(({ topic, status }) => [topic, status])).toEqual([
      ["Rotation", "practised"],
    ]);
    yield* answer('Quiz answer: "Clockwise", wrong.');
    expect(entries.map(({ topic, status }) => [topic, status])).toEqual([["Rotation", "shaky"]]);
  }),
);
