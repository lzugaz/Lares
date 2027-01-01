import { errorStatus, isServerUnreachable } from "@lares/core";
import { bestEffort } from "@lares/logging/best-effort";

/** Action ids, shared by the iOS categories, the notification extension and Android. */
export const NOTIFICATION_ACTION = {
  reply: "lares.reply",
  read: "lares.read",
  allow: "lares.allow",
  deny: "lares.deny",
  review: "lares.review",
  choice: "lares.choice.",
} as const;

/** iOS gives a background action about 30 seconds; this leaves time to say what happened. */
const ACTION_TIMEOUT_MS = 20_000;

/** What a push says about its chat. Only the fields an action needs. */
type NotificationActionData = {
  category?: string;
  botId?: string;
  groupId?: string;
  threadId?: string;
  spaceId?: string;
  deliveryId?: string;
  card?: { runId: string; messageId: string };
  choices?: Array<{ id: string; label: string }>;
};

export type ChatTarget = { botId: string } | { groupId: string };

/** `gone`: the card was answered or replaced. `queued`: kept, and sent when the app opens. */
export type ActionNotice = "gone" | "queued" | "notSent" | "unconfirmed";

export type NotificationActionDeps = {
  /** Loads the saved server and session; false when nobody is signed in. */
  ready(): Promise<boolean>;
  answer(
    target: ChatTarget,
    card: { runId: string; messageId: string; answer: string; expectedThreadId?: string },
    spaceId: string | undefined,
  ): Promise<void>;
  /** Sends through the outbox, so the text survives when the computer cannot be reached. */
  send(input: {
    target: ChatTarget;
    text: string;
    clientNonce: string;
    spaceId?: string;
    threadId?: string;
    replyToMessageId?: string;
  }): Promise<"sent" | "queued" | "failed">;
  markRead(target: ChatTarget, spaceId: string | undefined): Promise<void>;
  tell(notice: ActionNotice, data: NotificationActionData, keptText?: string): Promise<void>;
};

function string(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function notificationActionData(raw: unknown): NotificationActionData {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const card = data.card as { runId?: unknown; messageId?: unknown } | undefined;
  const runId = string(card?.runId);
  const messageId = string(card?.messageId);
  const choices = Array.isArray(data.choices)
    ? data.choices.flatMap((choice) => {
        const id = string(choice?.id);
        return id ? [{ id, label: string(choice?.label) ?? id }] : [];
      })
    : undefined;
  return {
    category: string(data.category),
    botId: string(data.botId),
    groupId: string(data.groupId),
    threadId: string(data.threadId),
    spaceId: string(data.spaceId),
    deliveryId: string(data.deliveryId),
    ...(runId && messageId ? { card: { runId, messageId } } : {}),
    ...(choices ? { choices } : {}),
  };
}

type Plan =
  | { do: "read" }
  | { do: "send"; text: string }
  | { do: "answer"; answer: string; typed: boolean };

/** Only what this kind of push offers; anything else does nothing. */
function plan(actionId: string, text: string | undefined, data: NotificationActionData) {
  const typed = text?.trim();
  const { category, card } = data;
  if (actionId === NOTIFICATION_ACTION.read && category === "lares.message")
    return { do: "read" } satisfies Plan;
  if (actionId === NOTIFICATION_ACTION.reply && typed) {
    if (category === "lares.message") return { do: "send", text: typed } satisfies Plan;
    if (category === "lares.question" && card)
      return { do: "answer", answer: typed, typed: true } satisfies Plan;
    return null;
  }
  if (!card) return null;
  if (category === "lares.approval") {
    if (actionId === NOTIFICATION_ACTION.allow)
      return { do: "answer", answer: "allow", typed: false } satisfies Plan;
    if (actionId === NOTIFICATION_ACTION.deny)
      return { do: "answer", answer: "deny", typed: false } satisfies Plan;
    return null;
  }
  if (category === "lares.question" && actionId.startsWith(NOTIFICATION_ACTION.choice)) {
    const choice = data.choices?.[Number(actionId.slice(NOTIFICATION_ACTION.choice.length))];
    if (choice) return { do: "answer", answer: choice.id, typed: false } satisfies Plan;
  }
  return null;
}

function failureStatus(error: unknown): number | undefined {
  return (
    errorStatus(error) ??
    (error && typeof error === "object" && "cause" in error ? errorStatus(error.cause) : undefined)
  );
}

/** One notification is acted on once, however often the system hands the tap over. */
const handled = new Set<string>();

export async function runNotificationAction(
  input: { actionId: string; text?: string; data: unknown },
  deps: NotificationActionDeps,
  timeoutMs = ACTION_TIMEOUT_MS,
): Promise<void> {
  const data = notificationActionData(input.data);
  const target: ChatTarget | null = data.groupId
    ? { groupId: data.groupId }
    : data.botId
      ? { botId: data.botId }
      : null;
  const step = plan(input.actionId, input.text, data);
  if (!target || !step || !data.deliveryId || handled.has(data.deliveryId)) return;
  const deliveryId = data.deliveryId;
  handled.add(deliveryId);
  const typed = step.do === "send" || (step.do === "answer" && step.typed);
  const keptText = typed ? input.text?.trim() : undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const act = async (): Promise<ActionNotice | null> => {
    if (!(await deps.ready())) return "notSent";
    if (step.do === "read") {
      await deps.markRead(target, data.spaceId);
      return null;
    }
    const send = (text: string, replyToMessageId?: string) =>
      deps.send({
        target,
        text,
        clientNonce: `push-reply:${deliveryId}`,
        spaceId: data.spaceId,
        threadId: data.threadId,
        replyToMessageId,
      });
    if (step.do === "send") {
      const sent = await send(step.text);
      if (sent !== "sent") return sent === "queued" ? "queued" : "notSent";
    } else {
      const card = data.card!;
      try {
        await deps.answer(
          target,
          {
            ...card,
            answer: step.answer,
            ...("botId" in target && data.threadId ? { expectedThreadId: data.threadId } : {}),
          },
          data.spaceId,
        );
      } catch (error) {
        if (failureStatus(error) === 409) return "gone";
        // A typed answer is kept as a reply to its card. A button press is never queued:
        // approving something later, unseen, is not what was tapped.
        if (step.typed && isServerUnreachable(error)) {
          const sent = await send(step.answer, card.messageId);
          if (sent !== "sent") return sent === "queued" ? "queued" : "notSent";
        } else throw error;
      }
    }
    // Answered: the chat has been seen. A failure here only leaves it unread.
    await bestEffort("mark a chat read", deps.markRead(target, data.spaceId));
    return null;
  };
  const notice = await Promise.race([
    act().catch((): ActionNotice => "notSent"),
    new Promise<ActionNotice>((resolve) => {
      timer = setTimeout(() => resolve("unconfirmed"), timeoutMs);
    }),
  ]);
  clearTimeout(timer);
  if (!notice || input.actionId === NOTIFICATION_ACTION.read) return;
  // A reply in the outbox is safe there; anything else is repeated back so it is not lost.
  await deps.tell(notice, data, notice === "queued" ? undefined : keptText);
}
