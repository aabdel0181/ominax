import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "@t3tools/contracts/chatAttachment";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";
import { describe, expect, it } from "vite-plus/test";

import { deriveProviderInstanceEntries } from "../../providerInstances";
import { getComposerPromptLengthValidationMessage } from "../chat/composerSubmission";
import { planSideChatSend } from "./sideChatSend.logic";

describe("planSideChatSend", () => {
  const providerEntry = {
    driverKind: ProviderDriverKind.make("codex"),
    enabled: true,
    isAvailable: true,
    models: [],
  };
  const ready = {
    canOperate: true,
    sendInFlight: false,
    shellReady: true,
    answeringPendingUserInput: false,
    providerEntry,
    model: "gpt-5.4",
    prompt: "  What is a Box?\n",
  };
  const antigravityEntry = deriveProviderInstanceEntries([
    {
      instanceId: ProviderInstanceId.make("antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: "error",
      auth: { status: "unauthenticated" },
      checkedAt: "2026-10-22T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ])[0]!;

  it("sends the trimmed prompt as the side chat's message", () => {
    expect(planSideChatSend(ready)).toEqual({
      _tag: "Ready",
      outgoingText: "What is a Box?",
      message: { text: "What is a Box?" },
    });
  });

  it.each([
    ["the environment can't be operated", { canOperate: false }, "no-operate-scope"],
    ["a send is already in flight", { sendInFlight: true }, "in-flight"],
    ["the side chat is still starting", { shellReady: false }, "starting"],
    ["the provider is unknown", { providerEntry: undefined }, "provider-unavailable"],
    [
      "the provider is disabled",
      { providerEntry: { ...providerEntry, enabled: false } },
      "provider-unavailable",
    ],
    [
      "the provider is unavailable",
      { providerEntry: { ...providerEntry, isAvailable: false } },
      "provider-unavailable",
    ],
    ["the prompt is blank", { prompt: " \n " }, "empty"],
  ] as const)("blocks when %s", (_case, override, reason) => {
    expect(planSideChatSend({ ...ready, ...override })).toEqual({ _tag: "Blocked", reason });
  });

  it("reports the earliest failing check", () => {
    const everyCheckFails = {
      ...ready,
      canOperate: false,
      sendInFlight: true,
      shellReady: false,
      providerEntry: undefined,
      prompt: "",
    };
    const reasons = [
      everyCheckFails,
      { ...everyCheckFails, canOperate: true },
      { ...everyCheckFails, canOperate: true, sendInFlight: false },
      { ...everyCheckFails, canOperate: true, sendInFlight: false, shellReady: true },
      {
        ...everyCheckFails,
        canOperate: true,
        sendInFlight: false,
        shellReady: true,
        providerEntry: antigravityEntry,
      },
      {
        ...everyCheckFails,
        canOperate: true,
        sendInFlight: false,
        shellReady: true,
        providerEntry,
      },
    ].map((input) => {
      const plan = planSideChatSend(input);
      return plan._tag === "Blocked" ? plan.reason : plan._tag;
    });
    expect(reasons).toEqual([
      "no-operate-scope",
      "in-flight",
      "starting",
      "provider-unavailable",
      "antigravity-unavailable",
      "empty",
    ]);
  });

  it("sends an image-only prompt", () => {
    expect(planSideChatSend({ ...ready, prompt: " \n ", attachmentCount: 1 })).toEqual({
      _tag: "Ready",
      outgoingText: ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
      message: { text: ATTACHMENT_ONLY_BOOTSTRAP_PROMPT },
    });
  });

  it("explains why signed-out Antigravity cannot send", () => {
    expect(planSideChatSend({ ...ready, providerEntry: antigravityEntry })).toEqual({
      _tag: "Blocked",
      reason: "antigravity-unavailable",
      message: "Sign in to Antigravity in provider settings before sending.",
    });
  });

  it("answers a pending question instead of sending", () => {
    expect(planSideChatSend({ ...ready, answeringPendingUserInput: true })).toEqual({
      _tag: "AnswerPendingInput",
    });
  });

  it("refuses a prompt over the provider's input limit", () => {
    const prompt = "x".repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS + 1);
    expect(planSideChatSend({ ...ready, prompt })).toEqual({
      _tag: "Invalid",
      message: getComposerPromptLengthValidationMessage(prompt),
    });
  });
});
