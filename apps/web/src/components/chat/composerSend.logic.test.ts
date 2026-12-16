import {
  EnvironmentId,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { describe, expect, it } from "vite-plus/test";
import type { ComposerThreadDraftState } from "../../composerDraftStore";
import {
  ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
  threadContextRecord,
} from "@t3tools/shared/composerContextReferences";
import {
  composerDraftContentChanged,
  environmentsReadingEveryThread,
  multipleModelSendBlock,
  planSideChatSend,
} from "./composerSend.logic";
import { getComposerPromptLengthValidationMessage } from "./composerSubmission";
import { deriveProviderInstanceEntries } from "../../providerInstances";

const local = EnvironmentId.make("local");
const localThread = threadContextRecord(scopeThreadRef(local, ThreadId.make("a")), "Local");

it("detects draft edits during upload preparation without treating upload metadata as an edit", () => {
  const image = {
    type: "image" as const,
    id: "image",
    name: "a.png",
    mimeType: "image/png",
    sizeBytes: 1,
    previewUrl: "blob:image",
    file: new File(["before"], "a.png", { type: "image/png" }),
  };
  const draft: ComposerThreadDraftState = {
    prompt: "before",
    images: [image],
    files: [
      {
        type: "file",
        id: "file",
        name: "a.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1,
        file: null,
      },
    ],
    nonPersistedImageIds: [],
    persistedAttachments: [],
    terminalContexts: [],
    previewAnnotations: [],
    reviewComments: [],
    threadContexts: [],
    environmentContexts: [],
    replyTo: null,
    modelSelectionByProvider: {},
    activeProvider: null,
    runtimeMode: null,
    interactionMode: null,
  };
  expect(
    composerDraftContentChanged(draft, {
      ...draft,
      files: [{ ...draft.files[0]!, uploadedAttachmentId: "upload", uploadEnvironmentId: local }],
    }),
  ).toBe(false);
  expect(composerDraftContentChanged(draft, { ...draft, prompt: "after" })).toBe(true);
  expect(composerDraftContentChanged(draft, { ...draft, files: [] })).toBe(true);
  expect(composerDraftContentChanged(draft, { ...draft, threadContexts: [localThread] })).toBe(
    true,
  );
  expect(composerDraftContentChanged(draft, { ...draft, images: [{ ...image }] })).toBe(false);
  expect(
    composerDraftContentChanged(draft, {
      ...draft,
      images: [{ ...image, file: new File(["after"], "a.png", { type: "image/png" }) }],
    }),
  ).toBe(true);
});

describe("multipleModelSendBlock", () => {
  const ready = {
    selectionCount: 2,
    serverSupportsWorktreeBootstrap: true,
    isLocalDraftThread: true,
    isGitRepo: true,
    branch: "main",
  };

  it("lets a new Git draft with a branch and models start", () => {
    expect(multipleModelSendBlock(ready)).toBeNull();
  });

  it("asks for a server update before checking the draft", () => {
    expect(
      multipleModelSendBlock({
        ...ready,
        serverSupportsWorktreeBootstrap: false,
        isGitRepo: false,
      }),
    ).toBe("server-outdated");
  });

  it.each([
    { isLocalDraftThread: false },
    { isGitRepo: false },
    { branch: null },
    { selectionCount: 0 },
  ])("needs a new Git thread with a branch and models (%o)", (override) => {
    expect(multipleModelSendBlock({ ...ready, ...override })).toBe("needs-new-git-thread");
  });
});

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

describe("environmentsReadingEveryThread", () => {
  const remote = EnvironmentId.make("remote");
  const remoteThread = threadContextRecord(scopeThreadRef(remote, ThreadId.make("b")), "Remote");
  const readers = (
    threadContexts: ReadonlyArray<typeof localThread>,
    draftEnvironmentId: EnvironmentId,
    linked: ReadonlyArray<EnvironmentId>,
  ) =>
    environmentsReadingEveryThread({
      threadContexts,
      candidateEnvironmentIds: [local, remote],
      draftEnvironmentId,
      linkedEnvironments: new Map(linked.map((id) => [id, id])),
    });

  it("keeps only a machine holding every thread, even when the draft's machine links to it", () => {
    expect(readers([remoteThread], local, [remote])).toEqual([remote]);
  });

  it("counts the draft's machine through its links when the threads are split", () => {
    expect(readers([localThread, remoteThread], local, [remote])).toEqual([local]);
    expect(readers([localThread, remoteThread], local, [])).toEqual([]);
    expect(readers([localThread, remoteThread], remote, [])).toEqual([]);
  });
});
