import { OrchestrationV2Command } from "@t3tools/contracts/orchestrationV2";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { commandFeatureUsage, featureUsage } from "./FeatureUsage.ts";

const command = Schema.decodeUnknownSync(OrchestrationV2Command);
const ids = { commandId: "command-private", threadId: "thread-private" };

it("counts T3 Learn features without their text", () => {
  expect(
    commandFeatureUsage(
      command({
        ...ids,
        type: "thread.side_chat.open",
        anchorThreadId: "lesson-private",
        anchor: {
          threadId: "lesson-private",
          messageId: "message-private",
          start: 0,
          end: 6,
          prefix: "",
          suffix: "",
        },
        excerpt: "secret",
        createdBy: "user",
        creationSource: "web",
      }),
    ),
  ).toEqual({ feature: "side_chat.open" });
  const finish = (discard?: boolean) =>
    commandFeatureUsage(
      command({
        ...ids,
        type: "thread.side_chat.done",
        createdBy: "user",
        creationSource: "web",
        ...(discard === undefined ? {} : { discard }),
      }),
    );
  expect(finish()).toEqual({ feature: "side_chat.finish", variant: "done" });
  expect(finish(true)).toEqual({ feature: "side_chat.finish", variant: "discard" });
  const lesson = { topic: "Secret topic", depth: "overview", purpose: "outcome" };
  expect(featureUsage(WS_METHODS.lessonCreate, { lesson })).toEqual({
    feature: "lesson.create",
    variant: "new_project",
  });
  expect(featureUsage(WS_METHODS.lessonCreate, { lesson, projectId: "project-private" })).toEqual({
    feature: "lesson.create",
    variant: "in_project",
  });
  expect(featureUsage(WS_METHODS.knowledgeRemove, { id: "entry-private" })).toEqual({
    feature: "knowledge_map.remove",
  });
  expect(featureUsage(WS_METHODS.coursesRemove, { id: "course-private" })).toEqual({
    feature: "course.remove",
  });
  const answer = (text: string) =>
    commandFeatureUsage(
      command({
        ...ids,
        type: "message.dispatch",
        messageId: "message-private",
        text,
        attachments: [],
        createdBy: "user",
        creationSource: "web",
        dispatchMode: { type: "start_immediately" },
      }),
    );
  expect(answer('Quiz answer: "Secret pick", wrong. My thinking: secret')).toEqual({
    feature: "quiz.answer",
    variant: "wrong",
  });
  expect(answer("Quiz answer: I don't know.")).toEqual({
    feature: "quiz.answer",
    variant: "unknown",
  });
  expect(
    featureUsage(WS_METHODS.learnFeatureUsed, { feature: "whats_new.action", variant: "courses" }),
  ).toEqual({ feature: "whats_new.action", variant: "courses" });
  expect(featureUsage(WS_METHODS.learnFeatureUsed, { feature: "knowledge_map.view" })).toEqual({
    feature: "knowledge_map.view",
  });
});
