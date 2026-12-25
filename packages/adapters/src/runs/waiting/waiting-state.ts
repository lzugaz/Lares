import type { MessageBlock, WaitingNeed } from "@lares/contracts";
import {
  chatSnoozed,
  isApprovalAskBlock,
  isOneShotRoutineCrons,
  isRunWaitingOnUser,
  isSecretAskBlock,
  plainTextFromMarkdown,
  truncatePlainText,
  WAITING_ITEM_MAX_AGE_MS,
} from "@lares/core";
import type { PrismaClient, WaitingItem } from "@lares/db";
import { storedMessageBlocks } from "@lares/db";

const DETAIL_MAX_CHARS = 180;
/** How long a paused Space's waits are put off before they are looked at again. */
const PAUSED_SPACE_RECHECK_MS = 60 * 60_000;

export interface WaitingState {
  item: WaitingItem;
  need: WaitingNeed;
  /** What the chat's own notification already says about it; never an approval's arguments. */
  detail: string;
  messageId: string | null;
  bot: { id: string; name: string; color: string; avatarSet: string };
  groupId: string | null;
  externalConversationId: string | null;
  /** The chat's notifications are off: listed, but no alert or push. */
  muted: boolean;
  /**
   * Follow-ups are held: until a time for a snooze or paused Space, or for good (`null`) when the
   * routine that asked was switched off.
   */
  hold?: { until: Date | null };
}

type Need = { need: WaitingNeed; detail: string; messageId: string | null; routineId?: string };

function line(text: string): string {
  return truncatePlainText(plainTextFromMarkdown(text), DETAIL_MAX_CHARS);
}

/** The card in this message the person has not used yet. */
export function openCardName(blocks: readonly MessageBlock[]): string | null {
  for (const block of blocks) {
    if (block.kind === "app_connect" && block.status === "pending") return block.name;
    if (block.kind === "mcp_approval" && block.status === "pending") return block.name;
  }
  return null;
}

async function runNeed(prisma: PrismaClient, item: WaitingItem): Promise<Need | null> {
  const run = await prisma.run.findUnique({
    where: { id: item.subjectId },
    select: { status: true, routineId: true },
  });
  if (!run || !isRunWaitingOnUser(run.status)) return null;
  const messages = await prisma.message.findMany({
    where: { runId: item.subjectId, role: "bot" },
    orderBy: { seq: "desc" },
    take: 5,
  });
  const routineId = run.routineId ?? undefined;
  const takeover = run.status === "waiting_takeover";
  for (const message of messages) {
    for (const block of storedMessageBlocks(message)) {
      if (takeover && block.kind === "computer") {
        return { need: "takeover", detail: line(block.text), messageId: message.id, routineId };
      }
      if (takeover || block.kind !== "ask" || block.status === "answered") continue;
      // An approval's title can name a recipient or subject, so it stays on the card.
      if (isApprovalAskBlock(block)) {
        return { need: "approval", detail: "", messageId: message.id, routineId };
      }
      const need = isSecretAskBlock(block) ? "signin" : "answer";
      return { need, detail: line(block.text), messageId: message.id, routineId };
    }
  }
  return { need: takeover ? "takeover" : "answer", detail: "", messageId: null, routineId };
}

/** A card or a question in a finished reply stands until the person writes in the chat again. */
async function messageNeed(prisma: PrismaClient, item: WaitingItem): Promise<Need | null> {
  const message = await prisma.message.findFirst({
    where: { id: item.subjectId, threadId: item.threadId },
  });
  if (!message) return null;
  const blocks = storedMessageBlocks(message);
  const card = item.kind === "card" ? openCardName(blocks) : null;
  if (item.kind === "card" && card === null) return null;
  const answered = await prisma.message.findFirst({
    where: { threadId: item.threadId, role: "user", seq: { gt: message.seq } },
    select: { id: true },
  });
  if (answered) return null;
  if (card !== null) return { need: "connect", detail: card, messageId: message.id };
  const text = blocks.map((block) => (block.kind === "text" ? block.text : "")).join("\n");
  return { need: "reply", detail: line(text.trim()), messageId: message.id };
}

/** A failure waits until the person has seen the chat, or something newer happened in it. */
async function failureNeed(prisma: PrismaClient, item: WaitingItem): Promise<Need | null> {
  const run = await prisma.run.findUnique({
    where: { id: item.subjectId },
    select: { status: true, error: true, routineId: true, createdAt: true },
  });
  if (run?.status !== "failed") return null;
  const [newerRun, unread] = await Promise.all([
    prisma.run.findFirst({
      where: {
        threadId: item.threadId,
        botId: item.botId,
        id: { not: item.subjectId },
        createdAt: { gt: run.createdAt },
      },
      select: { id: true },
    }),
    prisma.threadRead.findFirst({
      where: { threadId: item.threadId, userId: item.userId, unread: true },
      select: { threadId: true },
    }),
  ]);
  if (newerRun || !unread) return null;
  return {
    need: "failure",
    detail: line(run.error ?? ""),
    messageId: null,
    routineId: run.routineId ?? undefined,
  };
}

/**
 * Reads what one item still waits for, or null once it is answered, cancelled, expired or its bot
 * or member is gone. The item itself is never trusted to say it is still waiting.
 */
export async function waitingState(
  prisma: PrismaClient,
  item: WaitingItem,
  now: Date,
): Promise<WaitingState | null> {
  if (item.kind !== "run" && now.getTime() - item.since.getTime() > WAITING_ITEM_MAX_AGE_MS) {
    return null;
  }
  const found =
    item.kind === "run"
      ? await runNeed(prisma, item)
      : item.kind === "failure"
        ? await failureNeed(prisma, item)
        : await messageNeed(prisma, item);
  if (!found) return null;
  const [bot, thread, member, space, read, routine] = await Promise.all([
    prisma.bot.findUnique({
      where: { id: item.botId },
      select: {
        id: true,
        name: true,
        color: true,
        avatarSet: true,
        notifyOnFinish: true,
        archivedAt: true,
      },
    }),
    prisma.thread.findUnique({
      where: { id: item.threadId },
      select: { groupId: true, externalConversationId: true },
    }),
    prisma.spaceMember.findFirst({
      where: { spaceId: item.spaceId, userId: item.userId },
      select: { userId: true },
    }),
    prisma.space.findUnique({ where: { id: item.spaceId }, select: { pausedAt: true } }),
    prisma.threadRead.findFirst({
      where: { threadId: item.threadId, userId: item.userId },
      select: { snoozedUntil: true },
    }),
    found.routineId
      ? prisma.routine.findUnique({
          where: { id: found.routineId },
          select: { active: true, notify: true, crons: true },
        })
      : null,
  ]);
  if (!bot || bot.archivedAt || !thread || !member) return null;
  // A one-time routine is off as soon as it has fired; only a repeating one was switched off.
  const switchedOff = routine && !routine.active && !isOneShotRoutineCrons(routine.crons);
  const snoozedUntil = read?.snoozedUntil?.toISOString() ?? null;
  const hold = switchedOff
    ? { until: null }
    : space?.pausedAt
      ? { until: new Date(now.getTime() + PAUSED_SPACE_RECHECK_MS) }
      : chatSnoozed({ snoozedUntil }, now.getTime())
        ? { until: read?.snoozedUntil ?? null }
        : undefined;
  return {
    item,
    need: found.need,
    detail: found.detail,
    messageId: found.messageId,
    bot: { id: bot.id, name: bot.name, color: bot.color, avatarSet: bot.avatarSet },
    groupId: thread.groupId,
    externalConversationId: thread.externalConversationId,
    muted:
      found.need === "failure" && routine
        ? !routine.notify
        : !thread.groupId && !bot.notifyOnFinish,
    ...(hold ? { hold } : {}),
  };
}

/** Removes a settled item, unless the same run or message asked again meanwhile. */
export async function removeWaitingItem(prisma: PrismaClient, item: WaitingItem): Promise<void> {
  await prisma.waitingItem.deleteMany({ where: { id: item.id, since: item.since } });
}

const LIST_LIMIT = 50;

/**
 * What is still waiting on this person, the latest of it, oldest first, clearing what has since been settled.
 * Reads across their Spaces, so the caller runs it for the signed-in user only.
 */
export async function waitingStates(
  prisma: PrismaClient,
  userId: string,
  now = new Date(),
): Promise<WaitingState[]> {
  const items = await prisma.waitingItem.findMany({
    where: { userId },
    orderBy: [{ since: "desc" }, { id: "desc" }],
    take: LIST_LIMIT,
  });
  const states: WaitingState[] = [];
  for (const item of items.reverse()) {
    const state = await waitingState(prisma, item, now);
    if (state) states.push(state);
    else await removeWaitingItem(prisma, item);
  }
  return states;
}
