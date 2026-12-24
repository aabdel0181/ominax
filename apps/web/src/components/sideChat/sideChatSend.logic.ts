import type { OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";
import { mSource } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import type { ProviderInstanceEntry } from "../../providerInstances";
import {
  formatOutgoingPrompt,
  getAntigravitySendBlockReason,
  withMessageContext,
} from "../ChatView.logic";
import { getComposerPromptLengthValidationMessage } from "../chat/composerSubmission";

// Kept out of composerSend.logic: ChatView.logic reaches the connection runtime, and the
// composer draft store imports composerSend.logic, so the two would form an import cycle.
export type SideChatSendPlan =
  | {
      readonly _tag: "Blocked";
      readonly reason:
        | "no-operate-scope"
        | "in-flight"
        | "starting"
        | "provider-unavailable"
        | "antigravity-unavailable"
        | "empty";
      readonly message?: string;
    }
  | { readonly _tag: "AnswerPendingInput" }
  | { readonly _tag: "Invalid"; readonly message: string }
  | {
      readonly _tag: "Ready";
      readonly outgoingText: string;
      readonly message: { readonly text: string; readonly context?: OrchestrationMessageContext };
    };

/**
 * What Send does in the side-chat composer. The checks run in order: scope, in-flight, starting,
 * pending-input answer, provider, Antigravity, empty, then length. It reuses the lesson
 * composer's prompt helpers; `useComposerSend`'s own guards carry lesson-only concerns.
 */
export function planSideChatSend(
  input: {
    readonly canOperate: boolean;
    readonly sendInFlight: boolean;
    readonly shellReady: boolean;
    readonly answeringPendingUserInput: boolean;
    readonly providerEntry:
      | (Pick<ProviderInstanceEntry, "driverKind" | "enabled" | "isAvailable" | "models"> &
          Partial<Pick<ProviderInstanceEntry, "snapshot">>)
      | undefined;
    readonly model: string;
    readonly attachmentCount?: number;
    readonly prompt: string;
  },
  resolve: MessageResolver = mSource,
): SideChatSendPlan {
  if (!input.canOperate) return { _tag: "Blocked", reason: "no-operate-scope" };
  if (input.sendInFlight) return { _tag: "Blocked", reason: "in-flight" };
  if (!input.shellReady) return { _tag: "Blocked", reason: "starting" };
  if (input.answeringPendingUserInput) return { _tag: "AnswerPendingInput" };
  const entry = input.providerEntry;
  if (entry === undefined || !entry.enabled || !entry.isAvailable) {
    return { _tag: "Blocked", reason: "provider-unavailable" };
  }
  const text = input.prompt.trim();
  const messageText =
    text.length === 0
      ? input.attachmentCount && input.attachmentCount > 0
        ? ATTACHMENT_ONLY_BOOTSTRAP_PROMPT
        : ""
      : text;
  const antigravityBlock = getAntigravitySendBlockReason(entry.snapshot, input.model, resolve);
  if (antigravityBlock !== null)
    return { _tag: "Blocked", reason: "antigravity-unavailable", message: antigravityBlock };
  if (messageText.length === 0) return { _tag: "Blocked", reason: "empty" };
  const outgoingText = formatOutgoingPrompt({
    provider: entry.driverKind,
    model: input.model,
    models: entry.models,
    effort: null,
    text: messageText,
  });
  const lengthMessage = getComposerPromptLengthValidationMessage(outgoingText, resolve);
  if (lengthMessage !== null) return { _tag: "Invalid", message: lengthMessage };
  return {
    _tag: "Ready",
    outgoingText,
    // The side chat sends images as attachments and quotes as text, so there are no context records to inline.
    message: withMessageContext({
      text: outgoingText,
      context: undefined,
    }),
  };
}
