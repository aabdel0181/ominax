import { toServerClock } from "@t3tools/client-runtime/clock";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { formatWholeSecondsDuration } from "@t3tools/shared/orchestrationTimingCopy";
import type { M } from "gt-react";
import { mSource, msg } from "gt-react";
import { type LessonAnswerRun, lessonAnswerProgressStage } from "@t3tools/shared/quizCard";

export function formatWorkingTimerNow(
  startIso: string,
  environmentId: EnvironmentId,
  m: M,
  nowMs = Date.now(),
): string {
  const startedAtMs = Date.parse(startIso);
  return formatWholeSecondsDuration(toServerClock(environmentId, nowMs) - startedAtMs, m);
}

export function lessonAnswerProgressText(
  startIso: string,
  environmentId: EnvironmentId,
  nowMs: number,
  run: LessonAnswerRun,
  m: M = mSource,
): string {
  const startedAtMs = Date.parse(startIso);
  const elapsedSeconds = Number.isFinite(startedAtMs)
    ? Math.max(0, Math.floor((toServerClock(environmentId, nowMs) - startedAtMs) / 1000))
    : 0;
  const duration = formatWorkingTimerNow(startIso, environmentId, m, nowMs);
  return lessonAnswerProgressStage(elapsedSeconds, run) === "writing"
    ? m(msg`Writing the next step… ${{ duration }}`)
    : m(msg`Checking your answer… ${{ duration }}`);
}
