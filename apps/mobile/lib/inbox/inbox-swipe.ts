import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

export type InboxChatKind = "bot" | "group";
export type InboxRowAction = "read" | "unread" | "pin" | "unpin" | "mute" | "unmute";

export const INBOX_ROW_ACTIONS = {
  read: { label: msg`Mark as Read`, systemImage: "checkmark.message.fill" },
  unread: { label: msg`Mark as Unread`, systemImage: "message.badge.filled.fill" },
  pin: { label: msg`Pin`, systemImage: "pin.fill" },
  unpin: { label: msg`Unpin`, systemImage: "pin.slash.fill" },
  mute: { label: msg`Mute`, systemImage: "bell.slash.fill" },
  unmute: { label: msg`Unmute`, systemImage: "bell.fill" },
} as const satisfies Record<InboxRowAction, { label: MessageDescriptor; systemImage: string }>;

/**
 * Swipe right toggles read state; swipe left offers Pin, and Mute where the server has it
 * (bots only). A full swipe pins.
 */
export function inboxRowActions(chat: {
  unread?: boolean;
  pinned?: boolean;
  notifyOnFinish?: boolean;
}): { leading: InboxRowAction; trailing: InboxRowAction[] } {
  const trailing: InboxRowAction[] = [chat.pinned ? "unpin" : "pin"];
  if (chat.notifyOnFinish !== undefined) trailing.push(chat.notifyOnFinish ? "mute" : "unmute");
  return { leading: chat.unread ? "read" : "unread", trailing };
}

/** Every row action, as offered to screen readers and the long-press menu. */
export function inboxRowActionList(chat: Parameters<typeof inboxRowActions>[0]) {
  const { leading, trailing } = inboxRowActions(chat);
  return [leading, ...trailing];
}

export function chatTarget(kind: InboxChatKind, id: string) {
  return kind === "bot" ? { botId: id } : { groupId: id };
}
