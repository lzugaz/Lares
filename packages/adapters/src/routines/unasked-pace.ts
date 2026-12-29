import type { CheckInLevel } from "@lares/contracts";
import { WORKING_RUN_STATUSES } from "@lares/core";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Across all of one person's chats, in any 24 hours. */
const MAX_MESSAGES_PER_DAY = 3;
/** Turns, declined ones included: the most that writing first costs a person's model in a day. */
const MAX_TRIES_PER_DAY = 6;
const BETWEEN_MESSAGES_MS = 3 * HOUR_MS;
const MAX_CHAT_TRIES_PER_DAY = 2;
const BETWEEN_CHAT_TRIES_MS = 4 * HOUR_MS;
/** One failure may be the network; two in a row usually mean the model setup is broken. */
const BROKEN_BACKOFF_MS = 7 * DAY_MS;
const UNANSWERED_BEFORE_SLOWING = 3;

/**
 * The shortest time between two unasked messages in one chat. A little under the day or two it
 * stands for, so the hour does not drift later each time until it falls outside the daytime.
 */
const MESSAGE_INTERVAL_MS: Record<"assistant" | "bot", Record<CheckInLevel, number>> = {
  assistant: { less: 68 * HOUR_MS, normal: 20 * HOUR_MS, more: 8 * HOUR_MS },
  bot: { less: 140 * HOUR_MS, normal: 44 * HOUR_MS, more: 20 * HOUR_MS },
};

/** One turn nobody asked for, and whether it ended up saying anything. */
export type UnaskedTry = {
  threadId: string;
  createdAt: Date;
  status: string;
  messaged: boolean;
};

const within = (at: Date | undefined, ms: number, now: Date) =>
  Boolean(at) && now.getTime() - at!.getTime() < ms;

/** Whether this person can get another one now. `history` is theirs, newest first. */
export function personHasRoom(history: readonly UnaskedTry[], now: Date): boolean {
  const today = history.filter((one) => within(one.createdAt, DAY_MS, now));
  const messages = today.filter((one) => one.messaged);
  return (
    today.length < MAX_TRIES_PER_DAY &&
    messages.length < MAX_MESSAGES_PER_DAY &&
    !within(messages[0]?.createdAt, BETWEEN_MESSAGES_MS, now) &&
    // One at a time.
    !today.some((one) => (WORKING_RUN_STATUSES as readonly string[]).includes(one.status))
  );
}

/** Whether this chat is due. `history` is this chat's alone, newest first. */
export function chatIsDue(
  history: readonly UnaskedTry[],
  chat: { assistant: boolean; level: CheckInLevel; lastWroteAt: Date | undefined },
  now: Date,
): boolean {
  const [last, before] = history;
  if (history.filter((one) => within(one.createdAt, DAY_MS, now)).length >= MAX_CHAT_TRIES_PER_DAY)
    return false;
  if (within(last?.createdAt, BETWEEN_CHAT_TRIES_MS, now)) return false;
  if (last?.status === "failed") {
    const wait = before?.status === "failed" ? BROKEN_BACKOFF_MS : DAY_MS;
    if (within(last.createdAt, wait, now)) return false;
  }
  const messages = history.filter((one) => one.messaged);
  const oldest = messages[UNANSWERED_BEFORE_SLOWING - 1];
  const ignored = oldest && !(chat.lastWroteAt && chat.lastWroteAt >= oldest.createdAt);
  const interval = MESSAGE_INTERVAL_MS[chat.assistant ? "assistant" : "bot"][chat.level];
  return !within(messages[0]?.createdAt, ignored ? interval * 2 : interval, now);
}
