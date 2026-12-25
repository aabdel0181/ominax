import { useAtomValue } from "@effect/atom-react";
import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type AssistantCitation,
} from "@t3tools/contracts/assistantCitations";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import { SIDE_CHAT_EXCERPT_MAX_CHARS } from "@t3tools/contracts/orchestrationV2";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { BookOpenIcon, MessageCircleQuestionIcon, QuoteIcon, Volume2Icon } from "lucide-react";
import {
  type MouseEvent,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { resolveShortcutCommand, type ShortcutMatchContext } from "~/keybindings";
import {
  captureAssistantTextSelection,
  type AssistantCitationSourceAnchor,
} from "~/lib/assistantTextSelection";
import { isEditableFocused } from "~/lib/editableFocus";
import {
  isSelectionRectVisible,
  observeSelectionActions,
  resolveSelectionToolbarMaxWidth,
  resolveSelectionToolbarPosition,
  type SelectionPoint,
} from "~/lib/selectionActions";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { registerSideChatSelectionOwner } from "../sideChat/sideChatSelectionRegistry";
import { Button, type ButtonSize, type ButtonVariant } from "../ui/button";
import { usePortalContainer } from "../ui/portal-container";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { BackgroundThreadContext, HiddenThreadContext } from "./backgroundThread";

// Proposed-plan text is citable, but it is not a lesson reply that can anchor a side chat.
const isProposedPlan = (anchor: AssistantCitationSourceAnchor) =>
  anchor.source.closest("[data-proposed-plan]") !== null;

/** The selection as a citation, when it is text in one of `viewport`'s replies. */
function captureCitation(viewport: HTMLElement, threadRef: ScopedThreadRef) {
  // A thread pop-out shows the timeline in another window than the one running this code.
  const captured = captureAssistantTextSelection(viewport, viewport.ownerDocument.getSelection());
  const messageId = captured?.source.dataset.assistantCitationSource;
  if (!captured || !messageId) return null;
  const citation: AssistantCitation = {
    version: 1,
    ...threadRef,
    messageId: MessageId.make(messageId),
    ...captured.selector,
  };
  const sourceAnchor: AssistantCitationSourceAnchor = {
    source: captured.source,
    range: captured.range,
    viewport,
  };
  return { citation, sourceAnchor };
}

export function AssistantSelectionToolbar({
  viewport,
  isWorking,
  threadRef,
  onCite,
  getShortcutContext,
  readFromHere,
  onAskInSideChat,
  onCreateLesson,
  askPending = false,
  streamingMessageId = null,
}: {
  viewport: HTMLElement | null;
  isWorking: boolean;
  threadRef: ScopedThreadRef;
  onCite?: (citation: AssistantCitation, sourceAnchor: AssistantCitationSourceAnchor) => boolean;
  getShortcutContext?: ((target?: EventTarget | null) => ShortcutMatchContext) | undefined;
  /** Reads a reply aloud from the start of the selection. */
  readFromHere?: {
    readonly canRead: (messageId: MessageId) => boolean;
    readonly read: (messageId: MessageId, node: Node, offset: number) => void;
  };
  /** Renders the Ask action. Callers omit it when the environment has no side chats. */
  onAskInSideChat?:
    | ((citation: AssistantCitation, sourceAnchor: AssistantCitationSourceAnchor) => boolean)
    | undefined;
  onCreateLesson?: (
    citation: AssistantCitation,
    sourceAnchor: AssistantCitationSourceAnchor,
  ) => boolean;
  /** Another side chat is still starting. */
  askPending?: boolean;
  /** The reply still being written; Ask waits until it finishes. */
  streamingMessageId?: MessageId | null;
}) {
  const [selection, setSelection] = useState<{
    citation: AssistantCitation;
    placement: Pick<
      Parameters<typeof resolveSelectionToolbarPosition>[0],
      "bounds" | "selection" | "anchorLeft" | "release"
    >;
    sourceAnchor: AssistantCitationSourceAnchor;
  } | null>(null);
  const [focusedAction, setFocusedAction] = useState<"cite" | "read" | "ask" | "lesson">("cite");
  const toolbarRef = useRef<HTMLDivElement>(null);
  const citeButtonRef = useRef<HTMLButtonElement>(null);
  const actionsRef = useRef<ReturnType<typeof observeSelectionActions> | null>(null);
  // A sheet traps focus and dismisses on outside presses, so the toolbar must live inside it.
  const sheet = viewport?.closest<HTMLElement>('[data-slot="sheet-popup"]') ?? null;
  const backgroundThread = use(BackgroundThreadContext);
  const hiddenThread = use(HiddenThreadContext);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const gt = useGT();
  const view = useOwnerWindow();
  const portalContainer = usePortalContainer();
  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const toolbar = toolbarRef.current;
    if (!toolbar || event.isComposing || event.defaultPrevented) return;
    const citeButton = citeButtonRef.current;
    if (citeButton && !citeButton.disabled) {
      const context = getShortcutContext?.(event.target) ?? {
        editableFocus: isEditableFocused(event.target),
      };
      if (
        resolveShortcutCommand(event, keybindings, { context }) === "chat.citeSelection" &&
        // Screen readers can select reply text while focus stays in the composer.
        (!context.editableFocus ||
          (viewport !== null && captureAssistantTextSelection(viewport, view.getSelection())))
      ) {
        event.preventDefault();
        event.stopPropagation();
        citeButton.click();
        return;
      }
    }
    if (
      backgroundThread ||
      toolbar.contains(event.target as Node) ||
      event.key !== "Tab" ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return;
    }
    const action = toolbar.querySelector<HTMLButtonElement>("button:enabled");
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action.focus({ preventScroll: true });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the toolbar DOM node and places it beside the selection before paint; its size follows the actions shown
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar || !selection) return;
    const viewport = { width: view.innerWidth, height: view.innerHeight };
    // Set before measuring: a narrow timeline wraps the actions, which changes the height, and
    // an earlier position near the right edge would wrap them sooner.
    toolbar.style.left = "0px";
    toolbar.style.maxWidth = `${resolveSelectionToolbarMaxWidth({ bounds: selection.placement.bounds, viewport })}px`;
    const position = resolveSelectionToolbarPosition({
      ...selection.placement,
      release: onCite ? (selection.placement.release ?? null) : null,
      size: { width: toolbar.offsetWidth, height: toolbar.offsetHeight },
      viewport,
    });
    // The sheet is transformed, so it is the toolbar's containing block: measure from its padding edge.
    const sheetRect = sheet?.getBoundingClientRect();
    const originX = sheet && sheetRect ? sheetRect.left + sheet.clientLeft : 0;
    const originY = sheet && sheetRect ? sheetRect.top + sheet.clientTop : 0;
    toolbar.style.left = `${position.x - originX}px`;
    toolbar.style.top = `${position.y - originY}px`;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the working row can move the selection without a scroll or selectionchange
  useEffect(() => {
    if (!isWorking && toolbarRef.current) actionsRef.current?.selectionChanged();
  }, [isWorking]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to document selectionchange and keydown to track text selections in the viewport
  useEffect(() => {
    if (!viewport) return;
    const clear = () => setSelection(null);
    const update = (release: SelectionPoint | null) => {
      const target = captureCitation(viewport, threadRef);
      if (!target) {
        clear();
        return;
      }
      const captured = target.sourceAnchor;
      const rect = captured.range.getBoundingClientRect();
      const viewportRect = viewport.getBoundingClientRect();
      if (!isSelectionRectVisible(rect, [viewportRect])) {
        clear();
        return;
      }
      // A selection can cross blocks with different clipping ancestors.
      const common = captured.range.commonAncestorContainer;
      const walker = view.document.createTreeWalker(common, NodeFilter.SHOW_TEXT);
      let node = common.nodeType === Node.TEXT_NODE ? common : walker.nextNode();
      let visible = false;
      for (; node && !visible; node = walker.nextNode()) {
        if (!captured.range.intersectsNode(node)) continue;
        if (node.parentElement && getComputedStyle(node.parentElement).userSelect === "none")
          continue;
        const fragment = view.document.createRange();
        fragment.selectNodeContents(node);
        if (node === captured.range.startContainer) {
          fragment.setStart(node, captured.range.startOffset);
        }
        if (node === captured.range.endContainer) {
          fragment.setEnd(node, captured.range.endOffset);
        }
        if (!fragment.toString().trim()) continue;
        const lines = Array.from(fragment.getClientRects());
        if (!lines.some((line) => isSelectionRectVisible(line, [viewportRect]))) continue;
        const clips: Pick<DOMRect, "left" | "right" | "top" | "bottom">[] = [viewportRect];
        for (
          let element = node.parentElement;
          element && element !== viewport;
          element = element.parentElement
        ) {
          const style = getComputedStyle(element);
          const clipX = style.overflowX !== "visible";
          const clipY = style.overflowY !== "visible";
          if (!clipX && !clipY) continue;
          const bounds = element.getBoundingClientRect();
          const left = bounds.left + element.clientLeft;
          const top = bounds.top + element.clientTop;
          clips.push({
            left: clipX ? left : -Infinity,
            right: clipX ? left + element.clientWidth : Infinity,
            top: clipY ? top : -Infinity,
            bottom: clipY ? top + element.clientHeight : Infinity,
          });
        }
        visible = lines.some((line) => isSelectionRectVisible(line, clips));
      }
      if (!visible) {
        clear();
        return;
      }
      setSelection({
        ...target,
        placement: {
          bounds: viewportRect,
          selection: rect,
          // The message's own edge, so selections without a release point share one column.
          anchorLeft: captured.source.getBoundingClientRect().left,
          release,
        },
      });
    };
    const actions = observeSelectionActions({
      element: viewport,
      getActionElement: () => toolbarRef.current,
      restoreAfterScroll: true,
      immediateMultiClick: true,
      onSelection: update,
      onDismiss: clear,
    });
    actionsRef.current = actions;
    // Cite belongs to whichever visible timeline owns the selection; Tab stays foreground-only.
    if (!hiddenThread) view.document.addEventListener("keydown", handleKeyDown, true);
    view.document.addEventListener("selectionchange", actions.selectionChanged);
    return () => {
      view.document.removeEventListener("keydown", handleKeyDown, true);
      view.document.removeEventListener("selectionchange", actions.selectionChanged);
      actions.dispose();
      actionsRef.current = null;
    };
  }, [hiddenThread, threadRef, view, viewport]);

  const askBlockedReasonOf = (citation: AssistantCitation) =>
    citation.text.length > SIDE_CHAT_EXCERPT_MAX_CHARS
      ? `Side chats take up to ${SIDE_CHAT_EXCERPT_MAX_CHARS.toLocaleString("en-US")} characters`
      : streamingMessageId === citation.messageId
        ? "Available when this reply finishes"
        : askPending
          ? "Starting side chat…"
          : null;
  const dismiss = () => {
    actionsRef.current?.cancel();
    setSelection(null);
  };
  const askAbout = (target: ReturnType<typeof captureCitation>) => {
    if (
      !target ||
      isProposedPlan(target.sourceAnchor) ||
      askBlockedReasonOf(target.citation) !== null ||
      !onAskInSideChat?.(target.citation, target.sourceAnchor)
    ) {
      return false;
    }
    view.getSelection()?.removeAllRanges();
    dismiss();
    return true;
  };
  // Escape, a scroll or a resize hides the toolbar but keeps the selection, and the
  // shortcut still asks about it, so it reads the live selection, not the toolbar's.
  const askFromShortcut = useEffectEvent(() =>
    askAbout(viewport ? captureCitation(viewport, threadRef) : null),
  );
  const offersAsk = onAskInSideChat !== undefined;
  const createLesson = () => {
    if (
      !onCreateLesson ||
      !selection ||
      selection.citation.text.length > SIDE_CHAT_EXCERPT_MAX_CHARS
    )
      return false;
    const accepted = onCreateLesson(selection.citation, selection.sourceAnchor);
    if (accepted) {
      view.getSelection()?.removeAllRanges();
      dismiss();
    }
    return accepted;
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this viewport as the owner of the Ask in side chat shortcut while it is mounted
  useEffect(() => {
    if (!viewport || !offersAsk) return;
    return registerSideChatSelectionOwner({
      contains: (node) => viewport.contains(node),
      ask: () => askFromShortcut(),
    });
  }, [offersAsk, viewport]);

  if (!selection) return null;
  const askTooLong = selection.citation.text.length > SIDE_CHAT_EXCERPT_MAX_CHARS;
  const askBlockedReason = askBlockedReasonOf(selection.citation);
  const offersAskHere = onAskInSideChat !== undefined && !isProposedPlan(selection.sourceAnchor);
  const ask = () => askAbout(selection);
  const citeTooLong = selection.citation.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH;
  const cite = (event: MouseEvent<HTMLButtonElement>) => {
    let { sourceAnchor } = selection;
    // Keyboard activation reports detail 0. Keep the editor clear of a tapping finger.
    if (
      event.detail > 0 &&
      !("pointerType" in event.nativeEvent && event.nativeEvent.pointerType === "touch")
    ) {
      const source = sourceAnchor.source.getBoundingClientRect();
      sourceAnchor = {
        ...sourceAnchor,
        clickedAt: { x: event.clientX - source.left, y: event.clientY - source.top },
      };
    }
    if (citeTooLong || !onCite?.(selection.citation, sourceAnchor)) return false;
    view.getSelection()?.removeAllRanges();
    dismiss();
    return true;
  };
  const { messageId } = selection.citation;
  const readable = readFromHere?.canRead(messageId) === true;
  const read = () => {
    const { range } = selection.sourceAnchor;
    readFromHere?.read(messageId, range.startContainer, range.startOffset);
    view.getSelection()?.removeAllRanges();
    dismiss();
  };
  if (!onCite && !readable && !offersAskHere && !onCreateLesson) return null;
  // One action is in the tab order; the arrow keys move between them.
  const enabledActions = [
    onCite && !citeTooLong ? ("cite" as const) : null,
    readable ? ("read" as const) : null,
    offersAskHere ? ("ask" as const) : null,
    onCreateLesson && !askTooLong ? ("lesson" as const) : null,
  ].filter((action) => action !== null);
  const rovingAction = enabledActions.includes(focusedAction) ? focusedAction : enabledActions[0];
  return createPortal(
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label={gt`Selection actions`}
      className={`${sheet ? "absolute" : "fixed"} z-50 flex flex-wrap items-center gap-0.5 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg`}
      onPointerDown={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          dismiss();
          return;
        }
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        const buttons = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
        );
        const index = buttons.indexOf(event.target as HTMLButtonElement);
        if (index === -1) return;
        event.preventDefault();
        const step = event.key === "ArrowRight" ? 1 : -1;
        buttons[(index + step + buttons.length) % buttons.length]?.focus({ preventScroll: true });
      }}
    >
      {onCite ? (
        <Button
          ref={citeButtonRef}
          type="button"
          size="sm"
          variant="ghost"
          disabled={citeTooLong}
          tabIndex={rovingAction === "cite" ? 0 : -1}
          data-assistant-cite-action={
            hiddenThread ? undefined : citeTooLong ? "disabled" : "enabled"
          }
          aria-label={
            citeTooLong ? gt`Selection is too long to cite` : gt`Cite selection in composer`
          }
          onFocus={() => setFocusedAction("cite")}
          onClick={cite}
        >
          <QuoteIcon aria-hidden="true" />
          {citeTooLong
            ? gt`Shorten selection`
            : gt({ context: "verb, button that quotes the selected text" })`Cite`}
        </Button>
      ) : null}
      {readable ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          tabIndex={rovingAction === "read" ? 0 : -1}
          onFocus={() => setFocusedAction("read")}
          onClick={read}
        >
          <Volume2Icon aria-hidden="true" />
          {gt`Read from here`}
        </Button>
      ) : null}
      {offersAskHere ? (
        <AskInSideChatButton
          size="sm"
          variant="ghost"
          tooLong={askTooLong}
          blockedReason={askBlockedReason}
          tabIndex={rovingAction === "ask" ? 0 : -1}
          onFocus={() => setFocusedAction("ask")}
          onClick={ask}
        />
      ) : null}
      {onCreateLesson ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={askTooLong}
          tabIndex={rovingAction === "lesson" ? 0 : -1}
          aria-label={askTooLong ? gt`Shorten selection to create a lesson` : gt`Create a lesson`}
          onFocus={() => setFocusedAction("lesson")}
          onClick={createLesson}
        >
          <BookOpenIcon aria-hidden="true" />
          {askTooLong ? gt`Shorten selection` : gt`Create a lesson`}
        </Button>
      ) : null}
    </div>,
    sheet ?? portalContainer ?? document.body,
  );
}

export function AskInSideChatButton({
  size = "xs",
  variant = "glass",
  tooLong,
  blockedReason,
  tabIndex,
  onFocus,
  onClick,
}: {
  size?: ButtonSize;
  variant?: ButtonVariant;
  tooLong: boolean;
  blockedReason: string | null;
  tabIndex?: number;
  onFocus?: () => void;
  onClick: () => void;
}) {
  const gt = useGT();
  return (
    <Tooltip
      onOpenChange={(_open, details) => {
        // Focus opens the tooltip, which would otherwise swallow the Escape that dismisses.
        if (details.reason === "escape-key") details.allowPropagation();
      }}
    >
      <TooltipTrigger
        render={
          <Button
            type="button"
            size={size}
            variant={variant}
            tabIndex={tabIndex}
            aria-disabled={blockedReason !== null || undefined}
            aria-description={blockedReason ?? undefined}
            aria-label={tooLong ? gt`Shorten selection to ask in side chat` : gt`Ask in side chat`}
            onFocus={onFocus}
            onClick={() => {
              if (blockedReason === null) onClick();
            }}
          />
        }
      >
        <MessageCircleQuestionIcon aria-hidden="true" />
        {tooLong ? gt`Shorten selection` : gt`Ask in side chat`}
      </TooltipTrigger>
      {blockedReason ? <TooltipPopup side="top">{blockedReason}</TooltipPopup> : null}
    </Tooltip>
  );
}
