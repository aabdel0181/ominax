import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { lazy, Suspense } from "react";
import { create } from "zustand";

export type NewLessonRequest = {
  projectRef: ScopedProjectRef;
  inProject?: boolean;
  source?: { threadId: string; excerpt: string };
};

const useLessonDialog = create<{ request: NewLessonRequest | null }>(() => ({ request: null }));

const LazyNewLessonDialog = lazy(() =>
  import("./NewLessonDialog").then((module) => ({ default: module.NewLessonDialog })),
);

// Opened from a project's thread or draft, the lesson defaults to that project.
export function newLessonRequest(
  open: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId } | null | undefined,
  fallback: ScopedProjectRef | null,
): NewLessonRequest | null {
  if (open)
    return { projectRef: scopeProjectRef(open.environmentId, open.projectId), inProject: true };
  return fallback ? { projectRef: fallback } : null;
}

export function openNewLesson(request: NewLessonRequest) {
  useLessonDialog.setState({ request });
}

export function NewLessonDialogHost() {
  const request = useLessonDialog((state) => state.request);
  if (request === null) return null;
  return (
    <Suspense fallback={null}>
      <LazyNewLessonDialog
        request={request}
        onClose={() => useLessonDialog.setState({ request: null })}
      />
    </Suspense>
  );
}
