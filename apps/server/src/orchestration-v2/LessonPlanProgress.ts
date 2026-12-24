import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts/orchestrationV2";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import * as CourseService from "../course/CourseService.ts";
import * as KnowledgeMap from "../knowledgeMap.ts";
import { forkParked } from "../serverActivation.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

/**
 * APP-224: a lesson plan section goes into What you know the moment one of its cards is answered,
 * not at the next position move, so the last section is saved too. A miss on a section already
 * saved marks it shaky; a later pass makes it practised again.
 */
export const progressFromAnswer = Effect.fn("LessonPlanProgress.progressFromAnswer")(function* (
  threadId: ThreadId,
  message: Pick<OrchestrationV2ConversationMessage, "role" | "text" | "creationSource">,
) {
  if (message.role !== "user" || message.creationSource === "server") return;
  const grade = CourseService.cardGrade(message.text);
  if (grade === undefined) return;
  const course = yield* (yield* CourseService.CourseService)
    .get({ lessonThreadId: threadId })
    .pipe(Effect.orElseSucceed(() => undefined));
  const section = course?.units[(course.position?.unit ?? 1) - 1];
  if (course === undefined || !CourseService.isPlan(course) || section === undefined) return;
  const map = yield* KnowledgeMap.KnowledgeMap;
  const topic = CourseService.planTopic(section.title);
  const key = topic.toLowerCase();
  // A miss shakes only what this lesson's cards saved: never an explain-back, nor another course's topic.
  if (
    grade === "wrong" &&
    !(yield* map.list).some(
      (entry) =>
        entry.topic.trim().toLowerCase() === key &&
        entry.threadId === threadId &&
        entry.status !== undefined,
    )
  )
    return;
  yield* map.practise({
    topic,
    explanation:
      `${grade === "pass" ? "Passed" : "Missed"} a card in the lesson plan: ${section.title}`.slice(
        0,
        600,
      ),
    threadId,
    status: grade === "pass" ? "practised" : "shaky",
  });
});

export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const courses = yield* CourseService.CourseService;
  const map = yield* KnowledgeMap.KnowledgeMap;

  const onMessage = Effect.fn("LessonPlanProgress.onMessage")(
    function* (threadId: ThreadId, message: OrchestrationV2ConversationMessage) {
      if (CourseService.cardGrade(message.text) === undefined) return;
      if ((yield* projections.findThread(threadId))?.lesson === undefined) return;
      yield* progressFromAnswer(threadId, message).pipe(
        Effect.provideService(CourseService.CourseService, courses),
        Effect.provideService(KnowledgeMap.KnowledgeMap, map),
      );
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("lesson plan progress skipped", { threadId, cause }),
        ),
      ),
  );

  const start = Effect.fn("LessonPlanProgress.start")(function* () {
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        event.type === "message.updated" && event.payload.role === "user"
          ? onMessage(event.threadId, event.payload)
          : Effect.void,
      ),
    );
  });

  return { start };
});
