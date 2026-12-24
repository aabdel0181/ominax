import { describe, expect, it } from "vite-plus/test";
import { ThreadId, MessageId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";

import type { EnvironmentThreadShell } from "./models.ts";
import {
  deriveSideChatTree,
  deriveThreadRelationshipGraph,
  immediateThreadRelationships,
  resolveMergeBackTargetThreadId,
  selectLatestSubagentsByChildThread,
  threadRelationshipRowStatus,
} from "./threadRelationships.ts";

describe("thread relationships", () => {
  it.each([["running", "completed"]])(
    "keeps parent %s independent of child %s",
    (parentStatus, childStatus) => {
      const parent = ThreadId.make("parent");
      const child = ThreadId.make("child");
      const graph = deriveThreadRelationshipGraph({
        threads: [
          {
            id: parent,
            activityRunStatus: parentStatus,
            status: "cancelled",
            lineage: { parentThreadId: null },
          },
          {
            id: child,
            activityRunStatus: childStatus,
            lineage: { parentThreadId: parent, relationshipToParent: "fork" },
          },
        ] as never,
        projection: null,
      });
      expect(
        threadRelationshipRowStatus(graph, immediateThreadRelationships(graph, child)[0]!),
      ).toBe(parentStatus);
      expect(
        threadRelationshipRowStatus(graph, immediateThreadRelationships(graph, parent)[0]!),
      ).toBe(childStatus);
    },
  );

  it.each(["fork", "subagent"] as const)(
    "keeps the parent edge of an opened %s omitted from the shell",
    (relationshipToParent) => {
      const parent = ThreadId.make("parent");
      const child = ThreadId.make("omitted-child");
      const projection = {
        thread: {
          id: child,
          forkedFrom:
            relationshipToParent === "fork"
              ? { type: "run", threadId: parent, runId: "source-run" }
              : null,
          lineage: { rootThreadId: parent, parentThreadId: parent, relationshipToParent },
        },
        subagents: [],
        contextTransfers: [],
      } as never;
      const graph = deriveThreadRelationshipGraph({ threads: [], projection });
      expect(immediateThreadRelationships(graph, child)).toEqual([
        expect.objectContaining({
          threadId: parent,
          edge: expect.objectContaining({
            sourceThreadId: parent,
            targetThreadId: child,
            kind: relationshipToParent,
          }),
        }),
      ]);
      expect(resolveMergeBackTargetThreadId(projection)).toBe(
        relationshipToParent === "fork" ? parent : null,
      );
    },
  );

  it("combines subagent and transfer edges with archived shell state", () => {
    const parent = ThreadId.make("thread-parent");
    const child = ThreadId.make("thread-child");
    const transferTarget = ThreadId.make("thread-transfer");
    const graph = deriveThreadRelationshipGraph({
      threads: [
        {
          id: parent,
          title: "Parent",
          status: "completed",
          archivedAt: null,
          forkedFrom: null,
          lineage: { rootThreadId: parent, parentThreadId: null, relationshipToParent: null },
        },
        {
          id: child,
          title: "Subagent",
          status: "completed",
          archivedAt: "2026-06-24T00:00:00.000Z",
          forkedFrom: null,
          lineage: {
            rootThreadId: parent,
            parentThreadId: parent,
            relationshipToParent: "subagent",
          },
        },
      ] as never,
      projection: {
        thread: { id: parent },
        subagents: [{ childThreadId: child, status: "completed" }],
        contextTransfers: [
          {
            sourceThreadId: child,
            targetThreadId: transferTarget,
            status: "completed",
          },
        ],
      } as never,
    });

    expect(graph.nodes.get(child)?.thread?.archivedAt).not.toBeNull();
    expect(graph.nodes.get(transferTarget)?.missing).toBe(true);
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceThreadId: parent,
          targetThreadId: child,
          kind: "subagent",
        }),
        expect.objectContaining({
          sourceThreadId: child,
          targetThreadId: transferTarget,
          kind: "transfer",
        }),
      ]),
    );
  });

  it("resolves merge-back only for forks and prefers the recorded fork source", () => {
    const source = ThreadId.make("thread-source");
    const fallbackParent = ThreadId.make("thread-parent");
    const fork = ThreadId.make("thread-fork");

    expect(
      resolveMergeBackTargetThreadId({
        thread: {
          id: fork,
          forkedFrom: { type: "run", threadId: source, runId: "run-source" },
          lineage: {
            rootThreadId: source,
            parentThreadId: fallbackParent,
            relationshipToParent: "fork",
          },
        },
      } as never),
    ).toBe(source);
    expect(
      resolveMergeBackTargetThreadId({
        thread: {
          id: fork,
          forkedFrom: null,
          lineage: {
            rootThreadId: source,
            parentThreadId: fallbackParent,
            relationshipToParent: "fork",
          },
        },
      } as never),
    ).toBe(fallbackParent);
    expect(
      resolveMergeBackTargetThreadId({
        thread: {
          id: fork,
          forkedFrom: null,
          lineage: {
            rootThreadId: source,
            parentThreadId: fallbackParent,
            relationshipToParent: "subagent",
          },
        },
      } as never),
    ).toBeNull();
  });

  it("offers no merge-back target for a T3 Learn side chat, only for an upstream one", () => {
    const lesson = ThreadId.make("thread-lesson");
    const sideChat = ThreadId.make("thread-side-chat");

    expect(
      resolveMergeBackTargetThreadId({
        thread: {
          id: sideChat,
          forkedFrom: { type: "run", threadId: lesson, runId: "run-lesson" },
          lineage: {
            rootThreadId: lesson,
            parentThreadId: lesson,
            relationshipToParent: "fork",
          },
          sideChat: {
            lessonThreadId: lesson,
            anchor: {
              threadId: lesson,
              messageId: MessageId.make("message-1"),
              start: 0,
              end: 5,
              prefix: "",
              suffix: "",
            },
            label: "observation space",
            excerpt: "hello",
            done: null,
          },
        },
      } as never),
    ).toBeNull();
    expect(
      resolveMergeBackTargetThreadId({
        thread: {
          id: sideChat,
          forkedFrom: { type: "run", threadId: lesson, runId: "run-lesson" },
          lineage: {
            rootThreadId: lesson,
            parentThreadId: lesson,
            relationshipToParent: "fork",
            sideChat: true,
          },
        },
      } as never),
    ).toBe(lesson);
  });
});

const current = ThreadId.make("thread-current");

describe("web thread lineage ordering", () => {
  it("prefers a newer pending follow-up over a completed task, but keeps a running task over a queued follow-up stamped later", () => {
    const childA = ThreadId.make("thread-child-followup");
    const childB = ThreadId.make("thread-child-running");
    const earlier = DateTime.makeUnsafe("2026-06-01T10:00:00.000Z");
    const later = DateTime.makeUnsafe("2026-06-01T10:05:00.000Z");

    const selected = selectLatestSubagentsByChildThread([
      {
        id: "pending-after-completed",
        childThreadId: childA,
        status: "pending",
        startedAt: null,
        updatedAt: later,
      },
      {
        id: "completed-older",
        childThreadId: childA,
        status: "completed",
        startedAt: earlier,
        updatedAt: earlier,
      },
      {
        id: "queued-behind-running",
        childThreadId: childB,
        status: "pending",
        startedAt: later,
        updatedAt: later,
      },
      {
        id: "still-running",
        childThreadId: childB,
        status: "running",
        startedAt: earlier,
        updatedAt: earlier,
      },
    ]);

    expect(selected.get(childA)?.id).toBe("pending-after-completed");
    expect(selected.get(childB)?.id).toBe("still-running");

    const graph = deriveThreadRelationshipGraph({
      threads: [],
      projection: {
        thread: {
          id: current,
          forkedFrom: null,
          lineage: { rootThreadId: current, parentThreadId: null, relationshipToParent: null },
        },
        subagents: [
          {
            childThreadId: childA,
            status: "pending",
            startedAt: null,
            updatedAt: later,
          },
          {
            childThreadId: childA,
            status: "completed",
            startedAt: earlier,
            updatedAt: earlier,
          },
          {
            childThreadId: childB,
            status: "pending",
            startedAt: later,
            updatedAt: later,
          },
          {
            childThreadId: childB,
            status: "running",
            startedAt: earlier,
            updatedAt: earlier,
          },
        ],
        contextTransfers: [],
      } as never,
    });
    expect(graph.edges).toEqual([
      {
        sourceThreadId: current,
        targetThreadId: childA,
        kind: "subagent",
        status: "pending",
      },
      {
        sourceThreadId: current,
        targetThreadId: childB,
        kind: "subagent",
        status: "running",
      },
    ]);
  });
});

describe("side chat tree", () => {
  type SideChatTreeShell = Pick<EnvironmentThreadShell, "id" | "title" | "createdAt" | "sideChat">;

  const lessonId = ThreadId.make("thread-lesson");
  const lesson: SideChatTreeShell = {
    id: lessonId,
    title: "RL environments",
    createdAt: "2026-10-22T09:00:00.000Z",
    sideChat: null,
  };

  // A side chat is open until a note status is given, which makes it done.
  function sideChat(input: {
    readonly id: string;
    readonly parentId: ThreadId;
    readonly label: string;
    readonly createdAt: string;
    readonly lessonThreadId?: ThreadId;
    readonly noteStatus?: "generating" | "ready" | "none" | "failed";
  }): SideChatTreeShell {
    return {
      id: ThreadId.make(input.id),
      title: input.label,
      createdAt: input.createdAt,
      sideChat: {
        lessonThreadId: input.lessonThreadId ?? lessonId,
        anchor: {
          threadId: input.parentId,
          messageId: MessageId.make("message-1"),
          start: 0,
          end: input.label.length,
          prefix: "",
          suffix: "",
        },
        label: input.label,
        state: input.noteStatus === undefined ? "open" : "done",
        noteStatus: input.noteStatus ?? null,
        section: null,
        excerptLength: input.label.length,
      },
    };
  }

  const observationSpace = sideChat({
    id: "thread-observation-space",
    parentId: lessonId,
    label: "observation space",
    createdAt: "2026-10-22T09:10:00.000Z",
  });
  const box = sideChat({
    id: "thread-box",
    parentId: observationSpace.id,
    label: "Box",
    createdAt: "2026-10-22T09:20:00.000Z",
    noteStatus: "ready",
  });
  const reward = sideChat({
    id: "thread-reward-shaping",
    parentId: lessonId,
    label: "reward shaping",
    createdAt: "2026-10-22T09:15:00.000Z",
    noteStatus: "none",
  });

  it("lists the lesson first, then side chats depth-first in creation order", () => {
    expect(deriveSideChatTree([reward, box, lesson, observationSpace], lessonId)).toEqual([
      {
        threadId: lessonId,
        parentId: null,
        depth: 0,
        label: "RL environments",
        state: "lesson",
        noteStatus: null,
        section: null,
      },
      {
        threadId: observationSpace.id,
        parentId: lessonId,
        depth: 1,
        label: "observation space",
        state: "open",
        noteStatus: null,
        section: null,
      },
      {
        threadId: box.id,
        parentId: observationSpace.id,
        depth: 2,
        label: "Box",
        state: "done",
        noteStatus: "ready",
        section: null,
      },
      {
        threadId: reward.id,
        parentId: lessonId,
        depth: 1,
        label: "reward shaping",
        state: "done",
        noteStatus: "none",
        section: null,
      },
    ]);
  });

  it("leaves out other lessons' side chats and ordinary forks", () => {
    const otherLesson = sideChat({
      id: "thread-other-lesson-chat",
      parentId: lessonId,
      label: "elsewhere",
      createdAt: "2026-10-22T09:12:00.000Z",
      lessonThreadId: ThreadId.make("thread-other-lesson"),
    });
    const ordinaryFork: SideChatTreeShell = {
      id: ThreadId.make("thread-fork"),
      title: "A fork",
      createdAt: "2026-10-22T09:13:00.000Z",
      sideChat: null,
    };

    expect(
      deriveSideChatTree([lesson, otherLesson, ordinaryFork, reward], lessonId).map(
        (row) => row.threadId,
      ),
    ).toEqual([lessonId, reward.id]);
  });

  it("hangs a side chat whose parent is gone under the lesson, even without the lesson shell", () => {
    const orphan = sideChat({
      id: "thread-orphan",
      parentId: ThreadId.make("thread-deleted"),
      label: "orphan",
      createdAt: "2026-10-22T09:10:00.000Z",
    });

    expect(deriveSideChatTree([orphan], lessonId)).toEqual([
      {
        threadId: lessonId,
        parentId: null,
        depth: 0,
        label: "Lesson",
        state: "lesson",
        noteStatus: null,
        section: null,
      },
      {
        threadId: orphan.id,
        parentId: lessonId,
        depth: 1,
        label: "orphan",
        state: "open",
        noteStatus: null,
        section: null,
      },
    ]);
  });

  it("stops on a parent cycle and keeps both side chats reachable", () => {
    const firstId = ThreadId.make("thread-first");
    const secondId = ThreadId.make("thread-second");
    const first = sideChat({
      id: firstId,
      parentId: secondId,
      label: "first",
      createdAt: "2026-10-22T09:10:00.000Z",
    });
    const second = sideChat({
      id: secondId,
      parentId: firstId,
      label: "second",
      createdAt: "2026-10-22T09:11:00.000Z",
    });

    expect(
      deriveSideChatTree([lesson, second, first], lessonId).map((row) => [
        row.threadId,
        row.parentId,
        row.depth,
      ]),
    ).toEqual([
      [lessonId, null, 0],
      [firstId, lessonId, 1],
      [secondId, firstId, 2],
    ]);
  });

  it("treats a side chat anchored on itself as a cycle", () => {
    const selfId = ThreadId.make("thread-self");
    const self = sideChat({
      id: selfId,
      parentId: selfId,
      label: "self",
      createdAt: "2026-10-22T09:10:00.000Z",
    });

    expect(
      deriveSideChatTree([lesson, self], lessonId).map((row) => [
        row.threadId,
        row.parentId,
        row.depth,
      ]),
    ).toEqual([
      [lessonId, null, 0],
      [selfId, lessonId, 1],
    ]);
  });

  it("keeps the first shell when a thread id repeats", () => {
    const staleCopy = {
      ...reward,
      title: "stale",
      sideChat: { ...reward.sideChat!, label: "stale" },
    };

    expect(
      deriveSideChatTree([lesson, reward, staleCopy], lessonId).map((row) => row.label),
    ).toEqual(["RL environments", "reward shaping"]);
  });
});
