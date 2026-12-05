import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { lessonAnswerProgressText } from "./TimelineWorkGroupRows.logic";

describe("lessonAnswerProgressText", () => {
  const environmentId = EnvironmentId.make("progress-test");
  const startedAt = "2026-12-04T10:00:00.000Z";
  const at = (seconds: number) => Date.parse(startedAt) + seconds * 1_000;

  it("checks the answer for 10 s, then writes the next question, with the time in one message", () => {
    expect(lessonAnswerProgressText(startedAt, environmentId, at(7))).toBe(
      "Checking your answer… 7s",
    );
    expect(lessonAnswerProgressText(startedAt, environmentId, at(10))).toBe(
      "Writing your next question… 10s",
    );
  });
});
