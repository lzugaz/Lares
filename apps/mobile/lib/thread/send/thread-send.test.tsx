// @vitest-environment jsdom
import type { MessageBlock } from "@lares/contracts";
import { THREAD_MESSAGE_TEXT_MAX_LENGTH } from "@lares/contracts";
import { deferred } from "@lares/core/test-async";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { Alert } from "react-native";
import { expect, it, vi } from "vitest";
import { rpc } from "../../api/api";
import { hapticImpact, hapticSuccess } from "../../native/haptics";
import * as feedbackModule from "./thread-feedback";

const navigation = vi.hoisted(() => ({
  focused: true,
  isFocused() {
    return this.focused;
  },
}));

vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));
vi.mock("../../native/haptics", () => ({ hapticImpact: vi.fn(), hapticSuccess: vi.fn() }));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useNavigation: () => navigation,
}));
vi.mock("../../api/api", () => ({
  currentApiBase: () => "https://app.example",
  rpc: vi.fn(),
  selectedSpaceId: () => null,
}));
vi.mock("../../notifications/live-notifications", () => ({
  resumeLiveNotifications: async () => undefined,
}));
const { prepareUnsentSends } = vi.hoisted(() => ({
  prepareUnsentSends: vi.fn(async (): Promise<void> => undefined),
}));
vi.mock("./unsent-sends", () => ({ prepareUnsentSends }));
vi.mock("../../api/session", () => ({
  loadSessionToken: async () => "token",

  currentSessionGeneration: () => 1,
  registerSessionDiskCache: () => undefined,
}));

const { useThreadSend } = await import("./thread-send");
const { deliverSend } = feedbackModule;

type Sender = ReturnType<typeof useThreadSend>;
const _card = (
  id: string,
  pageId: string,
): { id: string; role: "bot"; blocks: MessageBlock[] } => ({
  id,
  role: "bot",
  blocks: [{ kind: "page", pageId, version: 1, title: `Page ${pageId}` }],
});
const said = (id: string, text: string) => ({
  id,
  role: "user" as const,
  blocks: [{ kind: "text" as const, text }],
});

/** The chat's sender with `messages` loaded, a composer holding what replies add to it. */
async function chat(
  messages: object[],
  shown: { botId: string; threadId: string } | object = {},
  onScreen?: string,
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const payloads: unknown[] = [];
  let sender!: Sender;
  let draft = "";
  const snapRef = { current: { messages, ...shown } as object };
  let attachmentKey = "bot:bot-1";
  const feedback = {
    setError: () => undefined,
    sendAttempt: (payload: unknown) => {
      payloads.push(payload);
      return { payload, clientNonce: "n1", artifactIds: new Map(), state: "queued" };
    },
    send: async () => undefined,
  };
  function Harness() {
    sender = useThreadSend({
      botId: "bot-1",
      readOnly: false,
      threadKey: "bot-1",
      history: {
        snapRef,
        pinnedAroundRef: { current: null },
        jumpScrollTarget: { current: null },
      },
      scroll: { follow: () => undefined, behavior: { current: { onOwnSend: () => undefined } } },
      feedback,
      attachments: {
        attachmentKey,
        pendingAttachments: [],
        setPendingAttachments: () => undefined,
        setAttachmentNotice: () => undefined,
      },
      activeBotId: { current: "bot-1" },
      activeGroupId: { current: undefined },
      isCurrentTarget: () => true,
      refresh: async () => undefined,
      showLatest: () => undefined,
      markCaughtUp: () => undefined,
      shownThreadIdRef: { current: onScreen },
    } as never);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));
  sender.composerRef.current = {
    snapshot: () => ({
      promptText: draft,
      mentions: [],
      skill: null,
      replyTargetId: sender.replyTarget?.id,
      replyQuotes: [],
      attachmentIds: [],
    }),
    addReply: (text: string) => {
      draft = draft ? `${draft} ${text}` : text;
    },
    reset: () => {
      draft = "";
    },
  } as never;
  const sent = async (): Promise<Record<string, unknown> | undefined> => {
    payloads.length = 0;
    await act(async () => sender.send());
    const request = vi.fn(async () => ({ seq: 1 }));
    const payload = payloads.at(-1) as Parameters<typeof deliverSend>[0];
    const attempt = { clientNonce: "n1", artifactIds: new Map() };
    await deliverSend(payload, attempt as never, request as never);
    return payload
      ? ((request.mock.calls.at(-1) as unknown[] | undefined)?.[1] as never)
      : undefined;
  };
  return {
    sender: () => sender,
    root,
    sent,
    snapRef,
    payloads,
    moveChat: (key: string) =>
      act(async () => {
        attachmentKey = key;
        root.render(createElement(Harness));
      }),
  };
}

it("taps only valid sends and confirms delivery only for the visible chat", async () => {
  let delivered!: Parameters<typeof feedbackModule.subscribeDelivered>[0];
  const subscription = vi
    .spyOn(feedbackModule, "subscribeDelivered")
    .mockImplementation((listener) => {
      delivered = listener;
      return () => {};
    });
  const view = await chat([]);
  vi.mocked(hapticImpact).mockClear();
  vi.mocked(hapticSuccess).mockClear();
  try {
    await act(async () => view.sender().send());
    expect(hapticImpact).not.toHaveBeenCalled();
    view.sender().composerRef.current?.addReply("Hello");
    await act(async () => view.sender().send());
    expect(hapticImpact).toHaveBeenCalledTimes(1);
    expect(hapticSuccess).not.toHaveBeenCalled();
    const attempt = {
      payload: {
        originThreadKey: "bot-1",
        initialBotTarget: "bot-1",
        botTarget: "bot-1",
        plan: {},
      },
    } as Parameters<typeof delivered>[0];
    delivered(attempt);
    expect(hapticSuccess).toHaveBeenCalledTimes(1);
    navigation.focused = false;
    delivered(attempt);
    navigation.focused = true;
    delivered({ ...attempt, payload: { ...attempt.payload, originThreadKey: "bot-2" } });
    expect(hapticSuccess).toHaveBeenCalledTimes(1);
  } finally {
    navigation.focused = true;
    await act(async () => view.root.unmount());
    subscription.mockRestore();
  }
});

it("binds a send to the chat on screen before its messages load", async () => {
  const view = await chat([], {}, "private-1");
  try {
    view.sender().composerRef.current?.addReply("before the page loads");
    expect(await view.sent()).toMatchObject({ expectedThreadId: "private-1" });
  } finally {
    await act(async () => view.root.unmount());
  }
});

it("drops a send whose chat moved between private and shared while it was prepared", async () => {
  const view = await chat([], { botId: "bot-1", threadId: "private-1" });
  try {
    prepareUnsentSends.mockImplementationOnce(async () => {
      view.snapRef.current = { messages: [], botId: "bot-1", threadId: "shared-1" };
    });
    view.sender().composerRef.current?.addReply("for me only");
    await act(async () => view.sender().send());
    expect(view.payloads).toEqual([]);
  } finally {
    await act(async () => view.root.unmount());
  }
});

it("does not confirm a card answer accepted after navigation leaves the mounted chat", async () => {
  const accept = deferred();
  vi.mocked(rpc).mockReturnValueOnce(accept.promise as never);
  const view = await chat([]);
  vi.mocked(hapticSuccess).mockClear();
  try {
    const saving = view.sender().answer({ id: "ask-1", runId: "run-1" } as never, "yes");
    navigation.focused = false;
    accept.resolve();
    await saving;
    expect(hapticSuccess).not.toHaveBeenCalled();
    navigation.focused = true;
    await view.sender().answer({ id: "ask-2", runId: "run-1" } as never, "yes");
    expect(hapticSuccess).toHaveBeenCalledOnce();
  } finally {
    navigation.focused = true;
    await act(async () => view.root.unmount());
  }
});

it("drops a picked reply and quotes when the bot moves this person to its other chat", async () => {
  const view = await chat([said("m1", "private words"), said("m2", "more")]);
  await act(async () => view.sender().replyToMessage(said("m1", "private words") as never));
  await act(async () => view.sender().addQuote(said("m2", "more") as never, "more"));
  await view.moveChat("bot:bot-1:thread-shared");
  expect(view.sender().replyTarget).toBeNull();
  expect(view.sender().replyQuotes).toEqual([]);
  await act(async () => view.root.unmount());
});

it("stacks picked passages and sends them alone, each with its comment", async () => {
  const view = await chat([said("m1", "first words"), said("m2", "second words")]);
  await act(async () => view.sender().addQuote(said("m1", "first words") as never, "first"));
  await act(async () => view.sender().addQuote(said("m2", "second words") as never, "second"));
  await act(async () => view.sender().setQuoteComment(1, " why? "));
  expect(await view.sent()).toMatchObject({
    text: undefined,
    replyToMessageId: undefined,
    replyQuotes: [
      { messageId: "m1", text: "first" },
      { messageId: "m2", text: "second", comment: "why?" },
    ],
  });
  await act(async () => view.root.unmount());
});

it("refuses text over the message limit with an alert and keeps the draft", async () => {
  const view = await chat([]);
  try {
    view.sender().composerRef.current?.addReply("a".repeat(THREAD_MESSAGE_TEXT_MAX_LENGTH + 1));
    await act(async () => view.sender().send());
    expect(Alert.alert).toHaveBeenCalledWith(
      "Failed to send message",
      "Messages can be up to 100,000 characters.",
    );
    // The draft is still in the composer: nothing was reset or queued.
    expect(view.sender().composerRef.current?.snapshot().promptText).toHaveLength(
      THREAD_MESSAGE_TEXT_MAX_LENGTH + 1,
    );

    view.sender().composerRef.current?.reset();
    view.sender().composerRef.current?.addReply("a".repeat(THREAD_MESSAGE_TEXT_MAX_LENGTH));
    expect(await view.sent()).toMatchObject({ text: "a".repeat(THREAD_MESSAGE_TEXT_MAX_LENGTH) });
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => view.root.unmount());
  }
});
