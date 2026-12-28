import type { SpaceBot, SpaceGroup } from "@lares/contracts";
import { hasChatRow, newestChatsFirst } from "@lares/core";
import type { MobileBot, MobileGroup } from "../api/mobile-types";
import type { InboxChatKind } from "./inbox-swipe";

export type ChatListItem = { key: string; spaceId?: string } & (
  | { kind: "bot"; chat: MobileBot | SpaceBot }
  | { kind: "group"; chat: MobileGroup | SpaceGroup }
);

type ChatSpace = {
  id?: string;
  bots: (MobileBot | SpaceBot)[];
  groups: (MobileGroup | SpaceGroup)[];
};

export function chatKey(kind: InboxChatKind, id: string) {
  return `${kind}:${id}`;
}

/**
 * One list, as a phone lists messages: the personal assistant on top, then pinned chats, then
 * the rest, each newest first. Bots and groups sit together. `spaces[0]` is the current space,
 * whose assistant leads.
 */
export function chatList(spaces: readonly ChatSpace[]): ChatListItem[] {
  const items = spaces.flatMap((space) => [
    ...space.bots.map((chat) => ({
      kind: "bot" as const,
      key: chatKey("bot", chat.id),
      spaceId: space.id,
      chat,
    })),
    ...space.groups.map((chat) => ({
      kind: "group" as const,
      key: chatKey("group", chat.id),
      spaceId: space.id,
      chat,
    })),
  ]);
  // Team members listed under their group have no row of their own.
  const shown = items.filter(
    (item) => hasChatRow(item.chat) && !("archivedAt" in item.chat && item.chat.archivedAt),
  );
  const assistant = shown.find((item) => item.kind === "bot" && item.chat.isAssistant);
  const rest = newestChatsFirst(
    shown
      .filter((item) => item !== assistant)
      .map((item) => ({
        item,
        lastMessageAt: item.chat.lastMessageAt,
        updatedAt: item.chat.updatedAt,
      })),
  ).map((entry) => entry.item);
  return [
    ...(assistant ? [assistant] : []),
    ...rest.filter((item) => item.chat.pinned),
    ...rest.filter((item) => !item.chat.pinned),
  ];
}

// Lowercase then compose, so "é" typed as one character or as "e" plus an accent compare equal.
function searchKey(text: string): string {
  return text.toLowerCase().normalize("NFC");
}

export function searchChats(items: readonly ChatListItem[], query: string): ChatListItem[] {
  const needle = searchKey(query.trim());
  if (!needle) return [...items];
  return items.filter((item) => searchKey(item.chat.name).includes(needle));
}
