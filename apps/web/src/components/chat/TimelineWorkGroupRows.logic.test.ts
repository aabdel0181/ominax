import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { lessonAnswerProgressText } from "./TimelineWorkGroupRows.logic";

describe("lessonAnswerProgressText", () => {
  const environmentId = EnvironmentId.make("progress-test");
  const startedAt = "2026-12-04T10:00:00.000Z";
  const at = (seconds: number) => Date.parse(startedAt) + seconds * 1_000;

  it("checks the answer for 10 s, then writes the next step, with the time in one message", () => {
    expect(lessonAnswerProgressText(startedAt, environmentId, at(7), "why-shown")).toBe(
      "Checking your answer… 7s",
    );
    expect(lessonAnswerProgressText(startedAt, environmentId, at(10), "why-shown")).toBe(
      "Writing the next step… 10s",
    );
    expect(lessonAnswerProgressText(startedAt, environmentId, at(40), "why-pending")).toBe(
      "Checking your answer… 40s",
    );
  });
});
