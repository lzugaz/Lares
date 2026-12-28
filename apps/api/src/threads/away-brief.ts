import type { WaitingState } from "@lares/adapters";
import { waitingPath, waitingStates } from "@lares/adapters";
import type { AwayBrief, AwayDone } from "@lares/contracts";
import { resolveBotAvatarSet } from "@lares/contracts";
import {
  BACKGROUND_HELPER_TRIGGER,
  BACKGROUND_RUN_TRIGGERS,
  HELPER_RESULT_TRIGGER,
  plainTextFromMarkdown,
  truncatePlainText,
} from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { assistantBotId, storedMessageBlocks } from "@lares/db";
import { openRunWhere } from "./runs.js";

/** How long without the person before coming back counts as having been away. */
export const AWAY_AFTER_MS = 3 * 60 * 60_000;
/** However long the absence, the brief looks back no further than this. */
const AWAY_LOOK_BACK_MS = 7 * 24 * 60 * 60_000;
const LINES = 3;
const DONE_RUNS_LIMIT = 200;
const DETAIL_MAX_CHARS = 180;
/** Runs nobody would call work done: the product's own turns and ones that report elsewhere. */
const NOT_DONE_TRIGGERS = [
  ...BACKGROUND_RUN_TRIGGERS,
  BACKGROUND_HELPER_TRIGGER,
  HELPER_RESULT_TRIGGER,
  "created",
  "call_end",
];

/** Records that the person did something now, keeping the start of an absence this ends. */
export async function touchAway(prisma: PrismaClient, userId: string, now = new Date()) {
  const state = await prisma.awayState.findUnique({ where: { userId } });
  if (!state) {
    await prisma.awayState.createMany({
      data: [{ userId, lastActiveAt: now }],
      skipDuplicates: true,
    });
    return;
  }
  const away = now.getTime() - state.lastActiveAt.getTime() >= AWAY_AFTER_MS;
  await prisma.awayState.update({
    where: { userId },
    data: {
      lastActiveAt: now,
      // An absence nobody has seen yet keeps its start, so this one only extends it.
      ...(away ? { awayFrom: state.awayFrom ?? state.lastActiveAt, returnedAt: now } : {}),
    },
  });
}

/** The absence that began at `since`, or earlier, has been seen. */
export async function seeAway(prisma: PrismaClient, userId: string, since: Date, now = new Date()) {
  await touchAway(prisma, userId, now);
  await prisma.awayState.updateMany({
    where: { userId, awayFrom: { lte: since } },
    data: { awayFrom: null, returnedAt: null },
  });
}

/** The stretch the person has not heard about, or null when they were not away. */
async function unseenAbsence(prisma: PrismaClient, userId: string, now: Date) {
  const state = await prisma.awayState.findUnique({ where: { userId } });
  if (!state) return null;
  const stillAway = now.getTime() - state.lastActiveAt.getTime() >= AWAY_AFTER_MS;
  const from = state.awayFrom ?? (stillAway ? state.lastActiveAt : null);
  const to = stillAway ? now : state.returnedAt;
  if (!from || !to) return null;
  return { from: new Date(Math.max(from.getTime(), now.getTime() - AWAY_LOOK_BACK_MS)), to };
}

/**
 * What needs the person, what failed and what got done while they were away, across their Spaces,
 * from stored facts only. Reads across Spaces, so the caller runs it for the signed-in user only.
 */
export async function awayBrief(
  prisma: PrismaClient,
  userId: string,
  now = new Date(),
): Promise<AwayBrief | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { awayBrief: true } });
  if (!user?.awayBrief) return null;
  const absence = await unseenAbsence(prisma, userId, now);
  if (!absence) return null;
  const { from, to } = absence;
  const waiting = (await waitingStates(prisma, userId, now))
    // A snoozed chat or paused Space stays quiet here as it does elsewhere.
    .filter((state) => !state.hold?.until)
    .filter((state) => state.item.since > from && state.item.since <= to)
    .reverse();
  const needs = waiting.filter((state) => state.need !== "failure");
  const failed = waiting.filter((state) => state.need === "failure");
  const done = await finishedWork(prisma, userId, {
    from,
    to,
    now,
    listed: waiting.map((state) => state.item.threadId),
  });
  if (!needs.length && !failed.length && !done.total) {
    // Nothing happened: forget the absence, so later work does not count as having happened in it.
    await prisma.awayState.updateMany({
      where: { userId, awayFrom: { not: null } },
      data: { awayFrom: null, returnedAt: null },
    });
    return null;
  }
  const rest = (total: number) => Math.max(0, total - LINES);
  return {
    since: from.toISOString(),
    assistant: await assistant(prisma, userId),
    needs: needs.slice(0, LINES).map(waitingEntry),
    failed: failed.slice(0, LINES).map(waitingEntry),
    done: done.lines,
    more: { needs: rest(needs.length), failed: rest(failed.length), done: rest(done.total) },
  };
}

function waitingEntry(state: WaitingState) {
  return {
    id: state.item.id,
    need: state.need,
    detail: state.detail,
    spaceId: state.item.spaceId,
    path: waitingPath(state),
    botId: state.bot.id,
    botName: state.bot.name,
    botColor: state.bot.color,
    botAvatarSet: resolveBotAvatarSet(state.bot.avatarSet),
    since: state.item.since.toISOString(),
  };
}

/**
 * The person's own runs that finished with a reply they have not read, the latest per chat.
 * Teammates' work in a shared chat is theirs to hear about, not this person's.
 */
async function finishedWork(
  prisma: PrismaClient,
  userId: string,
  { from, to, now, listed }: { from: Date; to: Date; now: Date; listed: string[] },
): Promise<{ lines: AwayDone[]; total: number }> {
  const memberships = await prisma.spaceMember.findMany({
    where: { userId },
    select: { spaceId: true },
  });
  const runs = await prisma.run.findMany({
    where: {
      userId,
      spaceId: { in: memberships.map((membership) => membership.spaceId) },
      status: "completed",
      completedAt: { gt: from, lte: to },
      trigger: { notIn: NOT_DONE_TRIGGERS },
      threadId: { notIn: listed },
      bot: { archivedAt: null },
      thread: openRunWhere(userId).thread,
      // Read elsewhere means already known; a chat in another app has nowhere to open here.
      AND: [
        ...openRunWhere(userId).AND,
        {
          thread: {
            externalConversationId: null,
            reads: {
              some: {
                userId,
                unread: true,
                OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }],
              },
            },
          },
        },
      ],
    },
    select: {
      id: true,
      spaceId: true,
      botId: true,
      threadId: true,
      completedAt: true,
      bot: { select: { name: true, color: true, avatarSet: true } },
      thread: { select: { groupId: true } },
      routine: { select: { name: true } },
    },
    orderBy: [{ completedAt: "desc" }, { id: "desc" }],
    take: DONE_RUNS_LIMIT,
  });
  if (!runs.length) return { lines: [], total: 0 };
  // A run that said nothing, such as a watch that found no change, got nothing done to report.
  const spoke = new Set(
    (
      await prisma.message.findMany({
        where: { runId: { in: runs.map((run) => run.id) }, role: "bot" },
        distinct: ["runId"],
        select: { runId: true },
      })
    ).map((message) => message.runId),
  );
  const chats = new Set<string>();
  const latest = runs.filter((run) => {
    if (!spoke.has(run.id) || chats.has(run.threadId)) return false;
    chats.add(run.threadId);
    return true;
  });
  const lines = await Promise.all(
    latest.slice(0, LINES).map(async (run): Promise<AwayDone> => {
      const reply = await prisma.message.findFirst({
        where: { runId: run.id, role: "bot" },
        orderBy: { seq: "desc" },
      });
      const text = reply
        ? storedMessageBlocks(reply)
            .map((block) => (block.kind === "text" ? block.text : ""))
            .join("\n")
        : "";
      const chat = run.thread.groupId ? `/app/g/${run.thread.groupId}` : `/app/${run.botId}`;
      return {
        id: run.id,
        detail:
          run.routine?.name ??
          truncatePlainText(plainTextFromMarkdown(text.trim()), DETAIL_MAX_CHARS),
        spaceId: run.spaceId,
        path: reply ? `${chat}?m=${encodeURIComponent(reply.id)}` : chat,
        botId: run.botId,
        botName: run.bot.name,
        botColor: run.bot.color,
        botAvatarSet: resolveBotAvatarSet(run.bot.avatarSet),
        since: (run.completedAt ?? to).toISOString(),
      };
    }),
  );
  return { lines, total: latest.length };
}

/** The bot that hands the brief over, under whatever name it has now. */
async function assistant(prisma: PrismaClient, userId: string): Promise<AwayBrief["assistant"]> {
  const botId = await assistantBotId(prisma, userId);
  const bot = botId
    ? await prisma.bot.findFirst({
        where: { id: botId, userId, archivedAt: null },
        select: { name: true, color: true, avatarSet: true },
      })
    : null;
  return botId && bot
    ? { botId, name: bot.name, color: bot.color, avatarSet: resolveBotAvatarSet(bot.avatarSet) }
    : null;
}
