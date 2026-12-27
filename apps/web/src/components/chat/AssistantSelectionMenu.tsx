import { useGT } from "gt-react";
import { BookOpenIcon, MessageCircleQuestionIcon, QuoteIcon, Volume2Icon } from "lucide-react";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { use, useState, type ComponentPropsWithRef, type MouseEventHandler, type Ref } from "react";
import { HiddenThreadContext } from "./backgroundThread";

export function AssistantSelectionMenu({
  ref,
  className = "fixed",
  onBlur,
  onKeyUp,
  citeButtonRef,
  tooLong,
  onCite,
  onAskInSideChat,
  askTooLong,
  askBlockedReason,
  onRead,
  onCreateLesson,
  dismiss,
}: Pick<ComponentPropsWithRef<"div">, "ref" | "className" | "onBlur" | "onKeyUp"> & {
  citeButtonRef?: Ref<HTMLButtonElement>;
  tooLong: boolean;
  onCite: MouseEventHandler<HTMLButtonElement> | undefined;
  onAskInSideChat: (() => void) | undefined;
  /** Over the side-chat excerpt limit, which is shorter than a citation's. */
  askTooLong: boolean;
  /** Ask stays focusable while blocked so its tooltip can say why. */
  askBlockedReason: string | null;
  onRead?: (() => void) | undefined;
  onCreateLesson?: (() => void) | undefined;
  dismiss: () => void;
}) {
  const hiddenThread = use(HiddenThreadContext);
  const gt = useGT();
  const [focusedAction, setFocusedAction] = useState<"cite" | "read" | "ask" | "lesson">("cite");
  // One action is in the tab order; the arrow keys move between them.
  const enabledActions = [
    onCite && !tooLong ? ("cite" as const) : null,
    onRead ? ("read" as const) : null,
    onAskInSideChat ? ("ask" as const) : null,
    onCreateLesson && !askTooLong ? ("lesson" as const) : null,
  ].filter((action) => action !== null);
  const rovingAction = enabledActions.includes(focusedAction) ? focusedAction : enabledActions[0];
  return (
    <div
      ref={ref}
      onBlur={onBlur}
      onKeyUp={onKeyUp}
      role="toolbar"
      data-assistant-selection-menu=""
      tabIndex={-1}
      aria-label={gt`Selection actions`}
      className={`${className} z-50 flex flex-wrap items-center gap-0.5 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg`}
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
          disabled={tooLong}
          tabIndex={rovingAction === "cite" ? 0 : -1}
          data-assistant-cite-action={hiddenThread ? undefined : tooLong ? "disabled" : "enabled"}
          aria-label={tooLong ? gt`Selection is too long to cite` : gt`Cite selection in composer`}
          onFocus={() => setFocusedAction("cite")}
          onClick={onCite}
        >
          <QuoteIcon aria-hidden="true" />
          {tooLong
            ? gt`Shorten selection`
            : gt({ context: "verb, button that quotes the selected text" })`Cite`}
        </Button>
      ) : null}
      {onRead ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          tabIndex={rovingAction === "read" ? 0 : -1}
          onFocus={() => setFocusedAction("read")}
          onClick={onRead}
        >
          <Volume2Icon aria-hidden="true" />
          {gt`Read from here`}
        </Button>
      ) : null}
      {onAskInSideChat ? (
        <AskInSideChatButton
          tooLong={askTooLong}
          blockedReason={askBlockedReason}
          tabIndex={rovingAction === "ask" ? 0 : -1}
          onFocus={() => setFocusedAction("ask")}
          onClick={onAskInSideChat}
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
          onClick={onCreateLesson}
        >
          <BookOpenIcon aria-hidden="true" />
          {askTooLong ? gt`Shorten selection` : gt`Create a lesson`}
        </Button>
      ) : null}
    </div>
  );
}

function AskInSideChatButton({
  tooLong,
  blockedReason,
  tabIndex,
  onFocus,
  onClick,
}: {
  tooLong: boolean;
  blockedReason: string | null;
  tabIndex: number;
  onFocus: () => void;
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
            size="sm"
            variant="ghost"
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
