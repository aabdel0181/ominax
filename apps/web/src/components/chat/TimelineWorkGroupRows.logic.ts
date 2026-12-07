import { toServerClock } from "@t3tools/client-runtime/clock";
import type { EnvironmentId } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { msg } from "gt-react";
import { m } from "~/i18n/messages";
import { type LessonAnswerRun, lessonAnswerProgressStage } from "@t3tools/shared/quizCard";

export function formatWorkingTimerNow(
  startIso: string,
  environmentId: EnvironmentId,
  nowMs = Date.now(),
  resolve = m,
): string {
  const startedAtMs = Date.parse(startIso);
  if (!Number.isFinite(startedAtMs)) {
    return resolve(msg`${{ seconds: 0 }}s`);
  }

  const elapsedSeconds = Math.max(
    0,
    Math.floor((toServerClock(environmentId, nowMs) - startedAtMs) / 1000),
  );
  if (elapsedSeconds < 60) {
    return resolve(msg`${{ seconds: elapsedSeconds }}s`);
  }

  return formatDuration(elapsedSeconds * 1_000, resolve);
}

export function lessonAnswerProgressText(
  startIso: string,
  environmentId: EnvironmentId,
  nowMs: number,
  run: LessonAnswerRun,
  resolve = m,
): string {
  const startedAtMs = Date.parse(startIso);
  const elapsedSeconds = Number.isFinite(startedAtMs)
    ? Math.max(0, Math.floor((toServerClock(environmentId, nowMs) - startedAtMs) / 1000))
    : 0;
  const duration = formatWorkingTimerNow(startIso, environmentId, nowMs, resolve);
  return lessonAnswerProgressStage(elapsedSeconds, run) === "writing"
    ? resolve(msg`Writing your next question… ${{ duration }}`)
    : resolve(msg`Checking your answer… ${{ duration }}`);
}
