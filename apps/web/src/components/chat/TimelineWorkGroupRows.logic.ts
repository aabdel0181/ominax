import { toServerClock } from "@t3tools/client-runtime/clock";
import type { EnvironmentId } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { msg } from "gt-react";
import { m } from "~/i18n/messages";
import { lessonAnswerProgressStage } from "@t3tools/shared/quizCard";

export function formatWorkingTimerNow(startIso: string, environmentId: EnvironmentId): string {
  const startedAtMs = Date.parse(startIso);
  if (!Number.isFinite(startedAtMs)) {
    return m(msg`${{ seconds: 0 }}s`);
  }

  const elapsedSeconds = Math.max(
    0,
    Math.floor((toServerClock(environmentId, Date.now()) - startedAtMs) / 1000),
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
  resolve = m,
): string {
  const startedAtMs = Date.parse(startIso);
  const elapsedSeconds = Number.isFinite(startedAtMs)
    ? Math.max(0, Math.floor((toServerClock(environmentId, nowMs) - startedAtMs) / 1000))
    : 0;
  const stage = lessonAnswerProgressStage({ elapsedSeconds, lesson: true, cardAnswer: true });
  const label =
    stage === "writing"
      ? resolve(msg("Writing your next question…"))
      : resolve(msg("Checking your answer…"));
  return `${label} ${formatWorkingTimerNowAt(startIso, environmentId, nowMs, resolve)}`;
}

function formatWorkingTimerNowAt(
  startIso: string,
  environmentId: EnvironmentId,
  nowMs: number,
  resolve = m,
): string {
  const startedAtMs = Date.parse(startIso);
  if (!Number.isFinite(startedAtMs)) return resolve(msg`${{ seconds: 0 }}s`);
  const elapsedSeconds = Math.max(
    0,
    Math.floor((toServerClock(environmentId, nowMs) - startedAtMs) / 1000),
  );
  return elapsedSeconds < 60
    ? resolve(msg`${{ seconds: elapsedSeconds }}s`)
    : formatDuration(elapsedSeconds * 1_000, resolve);
}
