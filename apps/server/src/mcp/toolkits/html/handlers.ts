import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { isSideChatThread } from "@t3tools/contracts/orchestrationV2";
import { TurnItemId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import {
  hasUnrenderedPictureMath,
  answerIsRestated,
  lessonCardAnswers,
  openLessonCardItemId,
  statesAnswer,
  stripHtmlText,
} from "@t3tools/shared/quizCard";
import { lessonCardFromToolItem } from "@t3tools/shared/toolOutput";

import * as HtmlRender from "../../../htmlRender/HtmlRender.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as ToolFailures from "../../ToolFailures.ts";
import { type Caller, loadCaller } from "../../threadAccess.ts";
import { HtmlPreviewToolkit, HtmlRenderToolkit, type HtmlToolkit } from "./tools.ts";
import { readShownTutor } from "../quiz/handlers.ts";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";

type HtmlError = Effect.Error<ReturnType<HtmlRender.HtmlRender["Service"]["preview" | "publish"]>>;

const toFailure = (error: HtmlError) => {
  const { message } = error;
  switch (error._tag) {
    case "HtmlRenderLocalImagesDeniedError":
      return new OrchestratorMcpFailure({ code: "capability_denied", message });
    case "HtmlRenderFileError":
    case "HtmlRenderFileNotFoundError":
    case "HtmlRenderFileTooLargeError":
    case "HtmlRenderImagesNotFoundError":
    case "HtmlRenderImageTooLargeError":
    case "HtmlRenderPageTooLargeError":
    case "HtmlRenderViewportHeightError":
      return new OrchestratorMcpFailure({ code: "invalid_request", message });
    case "HtmlRenderStoreError":
      return new OrchestratorMcpFailure({ code: "orchestration_error", message });
    case "PreviewBrowserInstallingError":
      return ToolFailures.orchestrationFailure("browser_install_pending", message);
    case "PreviewBrowserInstallError":
      return ToolFailures.orchestrationFailure("browser_install_failed", message);
    case "PreviewBrowserUnsupportedError":
      return ToolFailures.orchestrationFailure("browser_unsupported", message);
    case "PreviewBrowserRootError":
      return ToolFailures.orchestrationFailure("browser_root", message);
    case "PreviewBrowserSandboxError":
      return ToolFailures.orchestrationFailure("browser_sandbox", message);
    case "PreviewBrowserLibrariesError":
      return ToolFailures.orchestrationFailure("browser_libraries", message);
    case "HtmlRenderBrowserError":
      return ToolFailures.orchestrationFailure(error.stage, message);
  }
};

// The server reads the file, and each local image the page names, for the caller, so only a thread
// that reads files without asking may pass a path or name a local image; a supervised thread
// passes the HTML and image data its provider already let it read.
const pageSource = Effect.fn("HtmlToolkit.pageSource")(function* (input: {
  readonly html?: string | undefined;
  readonly path?: string | undefined;
}) {
  const { limits } = yield* loadCaller();
  const localImages = limits.runtimeMode === "full-access";
  // Some models fill the unused html with a space and repeat the call when it is refused.
  const html = input.path !== undefined && input.html?.trim() === "" ? undefined : input.html;
  if (html !== undefined && input.path === undefined) {
    return { html, localImages };
  }
  if (input.path === undefined || html !== undefined) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "Pass exactly one of html or path.",
    });
  }
  if (!localImages) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "Pass html instead of path: only full-access threads may pass a path.",
    });
  }
  return { path: input.path, localImages };
});

// Lesson pictures are plain HTML, so TeX shows raw; other threads may draw code or paths.
const refuseLessonPictureMath = Effect.fn("HtmlToolkit.refuseLessonPictureMath")(function* (
  html: string,
) {
  if (!hasUnrenderedPictureMath(html)) return;
  const { caller } = yield* loadCaller();
  if (caller === undefined || (!caller.tags?.includes("lesson") && !isSideChatThread(caller)))
    return;
  return yield* new OrchestratorMcpFailure({
    code: "invalid_request",
    message:
      'Pictures do not render TeX; write labels as plain words or Unicode, or use <sub>/<sup> in HTML (<tspan baseline-shift="sub"> in SVG). Then call html_render again.',
  });
});

// A side chat's picture must not show the answer to the card still open in its lesson.
const refuseOpenCardSpoiler = Effect.fn("HtmlToolkit.refuseOpenCardSpoiler")(function* (
  html: string,
) {
  const { caller, threads } = yield* loadCaller();
  const lessonThreadId = caller?.sideChat?.lessonThreadId;
  if (caller === undefined || lessonThreadId === undefined) return;
  const card = yield* Effect.gen(function* () {
    const { messages } = yield* threads.getProjectThreadRecords(
      { projectId: caller.projectId, threadId: lessonThreadId },
      ["messages"],
    );
    const itemId = openLessonCardItemId(messages);
    if (itemId === undefined) return undefined;
    const { item } = yield* threads.getTurnItem({
      threadId: lessonThreadId,
      itemId: TurnItemId.make(itemId),
    });
    return item?.type === "dynamic_tool" ? lessonCardFromToolItem(item) : undefined;
  }).pipe(Effect.orElseSucceed(() => undefined));
  const text = stripHtmlText(html);
  if (
    card === undefined ||
    !lessonCardAnswers(card).some(
      (answer) =>
        statesAnswer(html, answer) || ("keyPoints" in card && answerIsRestated(text, answer)),
    )
  )
    return;
  return yield* new OrchestratorMcpFailure({
    code: "invalid_request",
    message:
      "Not shown: this picture states the answer to the card the learner still has open in the lesson. Draw it again without that answer, and don't give it in words either.",
  });
});

const RENDERED = "Shown to the reader above your reply. Don't mention or describe the page";
// Walk r19 math: a side chat drew a picture, then sent only "your card is still open".
const renderedMessage = Effect.fn("HtmlToolkit.renderedMessage")(function* ({ caller }: Caller) {
  // Claude's text before this call is committed as the call starts, racing this read.
  const silent = (shown: { readonly visibleSinceLastUser: boolean } | undefined) =>
    shown !== undefined && !shown.visibleSinceLastUser;
  const pictureOnly =
    caller !== undefined &&
    isSideChatThread(caller) &&
    silent(yield* readShownTutor) &&
    silent(yield* Effect.andThen(Effect.sleep("1 second"), readShownTutor));
  return pictureOnly
    ? `${RENDERED}, but it doesn't answer them: they have read nothing from you since their message. Answer their question in words now.`
    : `${RENDERED}; reply with only what it doesn't already say.`;
});

// Lesson pictures wait behind silent preview/render loops (walk r17, r21).
const refuseLessonWithoutText = Effect.fn("HtmlToolkit.refuseLessonWithoutText")(function* (
  followUp: string,
) {
  const { caller } = yield* loadCaller();
  if (caller?.tags?.includes("lesson") !== true) return;
  // Claude's text before this call is committed as the call starts, racing this read.
  const visible = (shown: { readonly visibleSinceLastUser: boolean } | undefined) =>
    shown === undefined || shown.visibleSinceLastUser;
  if (
    !visible(yield* readShownTutor) &&
    !visible(yield* Effect.andThen(Effect.sleep("1 second"), readShownTutor))
  ) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: `Post your teaching text first (as text or with send_to_user), then ${followUp}.`,
    });
  }
});

const refuseLessonPreview = Effect.fn("HtmlToolkit.refuseLessonPreview")(function* () {
  yield* refuseLessonWithoutText("preview");
  const { caller, threads } = yield* loadCaller();
  if (caller?.tags?.includes("lesson") !== true) return;
  if (caller.activeRunId === null) return;
  const records = yield* threads
    .getProjectThreadRecords({ projectId: caller.projectId, threadId: caller.id }, ["turnItems"], {
      turnItemRunIds: [caller.activeRunId],
    })
    .pipe(Effect.orElseSucceed(() => undefined));
  const previews =
    records?.turnItems.filter(
      (item) =>
        item.type === "dynamic_tool" &&
        item.status === "completed" &&
        resolveT3McpToolId(item.toolName) === "html_preview",
    ).length ?? 0;
  if (previews >= 2) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "You have used two previews; render with html_render now.",
    });
  }
});

const handlers = {
  // Local-file access limits this host browser to T3-launched agents.
  html_preview: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const source = yield* pageSource(input);
      yield* refuseLessonPreview();
      const { png, ...preview } = yield* htmlRender
        .preview({
          ...source,
          threadId: scope.thread?.threadId,
          width: input.width,
          appearance: input.appearance,
        })
        .pipe(Effect.mapError(toFailure));
      return {
        ...preview,
        screenshot: {
          mimeType: "image/png" as const,
          data: png,
          width: preview.width,
          height: preview.capturedHeight,
        },
      };
    }),
  ),
  html_render: McpToolAccess.actsAsCaller((input, caller) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "html_render");
      const htmlRender = yield* HtmlRender.HtmlRender;
      const source = yield* pageSource(input);
      if (input.html !== undefined) {
        yield* refuseLessonPictureMath(input.html);
        yield* refuseOpenCardSpoiler(input.html);
      }
      yield* refuseLessonWithoutText("call html_render again");
      const reference = yield* htmlRender
        .publish({ ...source, threadId: thread.threadId, title: input.title, height: input.height })
        .pipe(Effect.mapError(toFailure));
      return {
        htmlRender: { ...reference, ...(input.forCard ? { forCard: input.forCard } : {}) },
        message: yield* renderedMessage(caller),
      };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof HtmlToolkit.tools>;

export const layerPreview = McpToolAccess.toLayer(HtmlPreviewToolkit, {
  html_preview: handlers.html_preview,
});

export const layerRender = McpToolAccess.toLayer(HtmlRenderToolkit, {
  html_render: handlers.html_render,
});
