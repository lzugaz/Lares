export type { RosterDropAction, RosterDropTarget } from "./roster-drop.js";
export { resolveRosterDrop } from "./roster-drop.js";

export type BotListSection<T> = {
  key: string;
  title: string | null;
  bots: T[];
};

type Section = { id: string; name: string };
type SectionedBot = { pinned: boolean; sectionId: string | null; isAssistant?: boolean };

export function groupBotsForSidebar<T extends SectionedBot>(
  bots: readonly T[],
  sections: readonly Section[],
  options: { includeEmptySections?: boolean; labels?: { pinned: string; unassigned: string } } = {},
): BotListSection<T>[] {
  const knownSectionIds = new Set(sections.map((section) => section.id));
  const pinned: T[] = [];
  const sectionMembers = new Map<string, T[]>();
  const unassigned: T[] = [];
  const grouped: BotListSection<T>[] = [];
  // Without sections the server's order already leads with the assistant. With them it gets a
  // group of its own above them, unless the person filed or pinned it.
  let assistant: T | undefined;

  for (const bot of bots) {
    if (bot.pinned) {
      pinned.push(bot);
    } else if (bot.sectionId && knownSectionIds.has(bot.sectionId)) {
      const members = sectionMembers.get(bot.sectionId) ?? [];
      members.push(bot);
      sectionMembers.set(bot.sectionId, members);
    } else if (bot.isAssistant && sections.length > 0) {
      assistant = bot;
    } else {
      unassigned.push(bot);
    }
  }

  if (pinned.length > 0) {
    grouped.push({ key: "pinned", title: options.labels?.pinned ?? "Pinned", bots: pinned });
  }
  if (assistant) grouped.push({ key: "assistant", title: null, bots: [assistant] });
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
        pinned.length > 0 || sections.length > 0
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
