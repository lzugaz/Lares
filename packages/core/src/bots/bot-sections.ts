export type { RosterDropAction, RosterDropTarget } from "./roster-drop.js";
export { resolveRosterDrop } from "./roster-drop.js";

export type BotListSection<T> = {
  key: string;
  title: string | null;
  bots: T[];
};

/** `bots` heads the rest of the list when there are no saved sections but the assistant leads it. */
type SidebarLabels = { pinned: string; assistant?: string; bots?: string; unassigned: string };

type Section = { id: string; name: string };
type DatedChat = { lastMessageAt?: string; updatedAt?: string };
type SectionedBot = DatedChat & {
  pinned: boolean;
  sectionId: string | null;
  isAssistant?: boolean;
};

/** When a chat last got a message. Servers before `lastMessageAt` send only `updatedAt`. */
export function lastMessageTime(chat: DatedChat): string {
  return chat.lastMessageAt ?? chat.updatedAt ?? "";
}

/** Chats as a phone lists texts: the newest message first. Ties and undated chats keep their order. */
export function newestChatsFirst<T extends DatedChat>(chats: readonly T[]): T[] {
  return [...chats].sort((a, b) => {
    const [first, second] = [lastMessageTime(a), lastMessageTime(b)];
    return first === second ? 0 : first < second ? 1 : -1;
  });
}

/** Splits a chat list into its headed groups, each with the newest message first. */
export function groupBotsForSidebar<T extends SectionedBot>(
  bots: readonly T[],
  sections: readonly Section[],
  options: { includeEmptySections?: boolean; labels?: SidebarLabels } = {},
): BotListSection<T>[] {
  const knownSectionIds = new Set(sections.map((section) => section.id));
  const pinned: T[] = [];
  const sectionMembers = new Map<string, T[]>();
  const unassigned: T[] = [];
  const grouped: BotListSection<T>[] = [];
  // The assistant gets a headed group of its own above the rest, so people can tell it from
  // their other bots, unless they filed or pinned it.
  let assistant: T | undefined;

  for (const bot of newestChatsFirst(bots)) {
    if (bot.pinned) {
      pinned.push(bot);
    } else if (bot.sectionId && knownSectionIds.has(bot.sectionId)) {
      const members = sectionMembers.get(bot.sectionId) ?? [];
      members.push(bot);
      sectionMembers.set(bot.sectionId, members);
    } else if (bot.isAssistant && !assistant) {
      assistant = bot;
    } else {
      unassigned.push(bot);
    }
  }

  if (pinned.length > 0) {
    grouped.push({ key: "pinned", title: options.labels?.pinned ?? "Pinned", bots: pinned });
  }
  if (assistant) {
    grouped.push({
      key: "assistant",
      title: options.labels?.assistant ?? "Personal assistant",
      bots: [assistant],
    });
  }
  for (const section of sections) {
    const members = sectionMembers.get(section.id) ?? [];
    if (members.length > 0 || options.includeEmptySections) {
      grouped.push({ key: `section:${section.id}`, title: section.name, bots: members });
    }
  }
  if (unassigned.length > 0) {
    grouped.push({
      key: "unassigned",
      title:
        assistant && sections.length === 0
          ? (options.labels?.bots ?? "Bots")
          : pinned.length > 0 || sections.length > 0
            ? (options.labels?.unassigned ?? "Unassigned")
            : null,
      bots: unassigned,
    });
  }

  return grouped;
}

/**
 * The list with one bot moved next to another, or the same list when that changes nothing. The
 * server keeps the assistant ahead of the rest, so it is never moved or passed.
 */
export function reorderBotTo<T extends { id: string; isAssistant?: boolean }>(
  bots: readonly T[],
  sourceId: string,
  targetId: string,
  side?: "before" | "after",
): readonly T[] {
  const sourceIndex = bots.findIndex((bot) => bot.id === sourceId);
  const targetIndex = bots.findIndex((bot) => bot.id === targetId);
  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return bots;
  const insertAt = side
    ? targetIndex + Number(side === "after") - Number(sourceIndex < targetIndex)
    : targetIndex;
  if (sourceIndex === insertAt) return bots;
  if (bots[sourceIndex]?.isAssistant || (bots[targetIndex]?.isAssistant && side !== "after")) {
    return bots;
  }
  const reordered = [...bots];
  const [source] = reordered.splice(sourceIndex, 1);
  if (!source) return bots;
  reordered.splice(insertAt, 0, source);
  return reordered;
}
