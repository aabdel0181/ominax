import { toServerClock } from "@t3tools/client-runtime/clock";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { type M, mSource, msg } from "gt-react";
import { type LessonAnswerRun, lessonAnswerProgressStage } from "@t3tools/shared/quizCard";

export function formatWorkingTimerNow(
  startIso: string,
  environmentId: EnvironmentId,
  m: M,
  nowMs = Date.now(),
): string {
  const startedAtMs = Date.parse(startIso);
  if (!Number.isFinite(startedAtMs)) {
    return m(msg`${{ seconds: 0 }}s`);
  }

  const elapsedSeconds = Math.max(
    0,
    Math.floor((toServerClock(environmentId, nowMs) - startedAtMs) / 1000),
  );
  if (elapsedSeconds < 60) {
    return m(msg`${{ seconds: elapsedSeconds }}s`);
  }

  return formatDuration(elapsedSeconds * 1_000, m);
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
