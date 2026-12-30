import { ContextTransferId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  OrchestrationV2Actor,
  OrchestrationV2AppThread,
  OrchestrationV2ContextSourcePoint,
  OrchestrationV2ContextTransfer,
  OrchestrationV2CreationSource,
  OrchestrationV2ProviderThread,
  OrchestrationV2ProviderTurnTokenUsage,
  OrchestrationV2Run,
  OrchestrationV2SideChat,
  OrchestrationV2ThreadProjection,
  sideChatContextThreadId,
  ThreadGroup,
  isAnySideChatThread,
} from "@t3tools/contracts/orchestrationV2";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

export interface ThreadForkPlanV2 {
  readonly targetThread: OrchestrationV2AppThread;
  readonly transfer: OrchestrationV2ContextTransfer;
}

export class ThreadForkPlanError extends Schema.TaggedError<ThreadForkPlanError>()(
  "ThreadForkPlanError",
  {
    sourceThreadId: ThreadId,
    targetThreadId: ThreadId,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

/** waiting means provider-finished with checkpoint capture pending. */
export function isForkableSourceRunStatus(status: OrchestrationV2Run["status"]): boolean {
  return (
    status === "completed" ||
    status === "waiting" ||
    status === "failed" ||
    status === "interrupted" ||
    status === "cancelled"
  );
}

export function forkableSourceRunStatusError(
  run: Pick<OrchestrationV2Run, "id" | "status">,
): string {
  return `Fork source run ${run.id} is ${run.status}; in-progress and rolled-back runs cannot be forked.`;
}

/**
 * The settings-copy half of planning a thread from another one: provider, model, modes, worktree,
 * branch and lineage under the source. Side-chat state belongs to the source alone, so it never
 * follows into the target.
 */
function planForkTargetThread(input: {
  readonly sourceThread: OrchestrationV2AppThread;
  readonly targetThreadId: ThreadId;
  readonly title: string;
  /** An agent's title is a chosen name; a client's is a stand-in ("X fork") the first message replaces. */
  readonly titleRenamed?: boolean;
  readonly forkedFrom: OrchestrationV2AppThread["forkedFrom"];
  /** Upstream's hidden side-chat fork (`lineage.sideChat`), never a T3 Learn side chat. */
  readonly sideChat?: boolean;
  /** On a regular fork of an upstream side chat, the thread that supplied its context. */
  readonly sideChatContextThreadId?: ThreadId | null;
  /** The group the fork joins. Never given for a side chat of either kind. */
  readonly group?: ThreadGroup;
  readonly createdBy: OrchestrationV2Actor;
  readonly creationSource: OrchestrationV2CreationSource;
  readonly createdAt: DateTime.Utc;
}): OrchestrationV2AppThread {
  const {
    sideChat: _sideChat,
    sideChatNoteDeliveries: _sideChatNoteDeliveries,
    t3CodeCopiedAt: _t3CodeCopiedAt,
    // The remote parent delegated the source thread, and an agent launched it, not its forks.
    delegatedFrom: _delegatedFrom,
    launchedFrom: _launchedFrom,
    // Nor is a fork a step of the run its source was one of, or part of its move.
    workflowRun: _workflowRun,
    handoff: _handoff,
    movedFrom: _movedFrom,
    settleOnMerge: _settleOnMerge,
    movedSubagentBranches: _movedSubagentBranches,
    // The source's rewind is not the fork's to wait on.
    rollbackRequestId: _rollbackRequestId,
    // A side chat or a hidden fork joins no group, and no fork does while Thread groups is off.
    group: _group,
    ...sourceThread
  } = input.sourceThread;
  return {
    ...sourceThread,
    ...(input.group === undefined ? {} : { group: input.group }),
    // PR context follows the conversation; watches and review ownership stay with the source.
    pullRequests: sourceThread.pullRequests?.map(
      ({ watch: _watch, endedWatch: _endedWatch, reviewTarget: _reviewTarget, ...link }) => link,
    ),
    createdBy: input.createdBy,
    creationSource: input.creationSource,
    id: input.targetThreadId,
    title: input.title,
    // The source's title job and rename stay with the source thread.
    titleRegeneration: null,
    lastTitleRegeneration: null,
    titleRenamed: input.titleRenamed === true,
    activeProviderThreadId: null,
    lineage: {
      parentThreadId: sourceThread.id,
      relationshipToParent: "fork",
      rootThreadId: sourceThread.lineage.rootThreadId,
      ...(input.sideChatContextThreadId == null
        ? {}
        : { sideChatContextThreadId: input.sideChatContextThreadId }),
      ...(input.sideChat ? { sideChat: true } : {}),
    },
    forkedFrom: input.forkedFrom,
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    lastSnoozeWakeAt: null,
    limitRecovery: null,
    rollbackFailure: null,
    rollbackUnrestored: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    activeOrderAt: null,
    autoSettleDisabledAt: null,
    // A guest link belongs to the thread it was made for.
    guestShare: null,
    lastResultAt: null,
    lastVisitedAt: null,
    // A fork is a new thread; it does not inherit how often the source was opened.
    opens: null,
    deletedAt: null,
  };
}

/**
 * Plans a side chat as a child of its anchor thread. It reuses the fork settings copy but is not a
 * fork: no source run, no context transfer, and nothing of the anchor's own pins, title
 * regeneration, limit recovery, history origin, pull requests, rollback state, delegation or move
 * to another machine.
 */
export function planSideChatThread(input: {
  readonly anchorThread: OrchestrationV2AppThread;
  readonly threadId: ThreadId;
  readonly sideChat: OrchestrationV2SideChat;
  readonly createdBy: OrchestrationV2Actor;
  readonly creationSource: OrchestrationV2CreationSource;
  readonly createdAt: DateTime.Utc;
}): OrchestrationV2AppThread {
  const {
    pinnedAt: _pinnedAt,
    pinOrderKey: _pinOrderKey,
    titleRegeneration: _titleRegeneration,
    limitRecovery: _limitRecovery,
    historyOrigin: _historyOrigin,
    pullRequests: _pullRequests,
    linkedPullRequest: _linkedPullRequest,
    branchPullRequest: _branchPullRequest,
    rollbackRequestId: _rollbackRequestId,
    rollbackFailure: _rollbackFailure,
    ...thread
  } = planForkTargetThread({
    sourceThread: input.anchorThread,
    targetThreadId: input.threadId,
    title: input.sideChat.label,
    forkedFrom: null,
    createdBy: input.createdBy,
    creationSource: input.creationSource,
    createdAt: input.createdAt,
  });
  return { ...thread, sideChat: input.sideChat };
}

export interface ThreadForkServiceV2Shape {
  readonly plan: (input: {
    readonly sourceProjection: Pick<OrchestrationV2ThreadProjection, "thread">;
    /** Null only for a side chat whose parent has no stable run yet. */
    readonly sourceRun: OrchestrationV2Run | null;
    readonly sourceProviderThread: OrchestrationV2ProviderThread | undefined;
    readonly sourceTokenUsage?: OrchestrationV2ProviderTurnTokenUsage | undefined;
    readonly canonicalSourcePoint: OrchestrationV2ContextSourcePoint;
    readonly transferId: ContextTransferId;
    readonly targetThreadId: ThreadId;
    readonly title?: string;
    readonly sideChat?: boolean;
    /** The group the fork joins: its source's, or one made for both. Not for a side chat. */
    readonly group?: ThreadGroup;
    readonly createdBy: OrchestrationV2Actor;
    readonly creationSource: OrchestrationV2CreationSource;
    readonly createdAt: DateTime.Utc;
  }) => Effect.Effect<ThreadForkPlanV2, ThreadForkPlanError>;
}

export class ThreadForkServiceV2 extends Context.Service<
  ThreadForkServiceV2,
  ThreadForkServiceV2Shape
>()("t3/orchestration-v2/ThreadForkService/ThreadForkServiceV2") {}

export const layer: Layer.Layer<ThreadForkServiceV2> = Layer.succeed(
  ThreadForkServiceV2,
  ThreadForkServiceV2.of({
    plan: Effect.fn("ThreadForkService.plan")(function* (input) {
      const { sourceRun } = input;
      const sourceLineage = input.sourceProjection.thread.lineage;
      // T3 Learn side chats count too; Orchestrator's side-chat fork lock order relies on it.
      const sourceIsSideChat = isAnySideChatThread(input.sourceProjection.thread);
      // A task a linked environment delegated here is a subagent of a remote thread.
      if (
        input.sideChat &&
        (sourceIsSideChat ||
          sourceLineage.relationshipToParent === "subagent" ||
          input.sourceProjection.thread.delegatedFrom !== undefined)
      ) {
        return yield* new ThreadForkPlanError({
          sourceThreadId: input.sourceProjection.thread.id,
          targetThreadId: input.targetThreadId,
          cause: sourceIsSideChat
            ? "A side chat cannot start another side chat."
            : "A subagent cannot start a side chat.",
        });
      }
      if (sourceRun !== null && !isForkableSourceRunStatus(sourceRun.status)) {
        return yield* new ThreadForkPlanError({
          sourceThreadId: input.sourceProjection.thread.id,
          targetThreadId: input.targetThreadId,
          cause: forkableSourceRunStatusError(sourceRun),
        });
      }
      const targetThread = planForkTargetThread({
        sourceThread: input.sourceProjection.thread,
        targetThreadId: input.targetThreadId,
        title: input.title ?? `${input.sourceProjection.thread.title} fork`,
        titleRenamed: input.createdBy === "agent" && input.title !== undefined,
        forkedFrom:
          sourceRun === null
            ? null
            : { type: "run", threadId: input.sourceProjection.thread.id, runId: sourceRun.id },
        ...(input.sideChat ? { sideChat: true } : {}),
        sideChatContextThreadId: input.sideChat ? null : sideChatContextThreadId(sourceLineage),
        ...(input.group === undefined ? {} : { group: input.group }),
        createdBy: input.createdBy,
        creationSource: input.creationSource,
        createdAt: input.createdAt,
      });
      const transfer: OrchestrationV2ContextTransfer = {
        id: input.transferId,
        type: "fork",
        sourceThreadId: input.sourceProjection.thread.id,
        targetThreadId: input.targetThreadId,
        sourcePoint: input.canonicalSourcePoint,
        basePoint: null,
        sourceProviderInstanceId:
          sourceRun?.providerInstanceId ?? input.sourceProjection.thread.providerInstanceId,
        // Only native forks retain this context; portable handoffs rebuild it.
        sourceTokenUsage:
          (sourceRun?.status === "completed" || sourceRun?.status === "waiting") &&
          input.sourceProviderThread?.nativeThreadRef?.strength === "strong"
            ? input.sourceTokenUsage
            : undefined,
        targetProviderInstanceId: null,
        targetRunId: null,
        status: "pending",
        resolution: null,
        createdBy: input.createdBy,
        error:
          input.sourceProviderThread?.nativeThreadRef?.strength === "strong"
            ? null
            : "Source provider thread does not expose a strong native thread ref.",
        createdAt: input.createdAt,
        updatedAt: input.createdAt,
        consumedAt: null,
      };
      return { targetThread, transfer };
    }),
  }),
);
