import { PERSON_RUN_TRIGGERS } from "@lares/core";
import type { Prisma, PrismaClient } from "@lares/db";
import {
  isUniqueViolation,
  STRATEGIC_INITIATIVE_NONCE_PREFIX,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@lares/db";
import type { UnaskedTry } from "./unasked-pace.js";
import { personHasRoom } from "./unasked-pace.js";

// Unasked messages arrive in waking hours; a due one waits for the next sweep inside them.
const SOCIABLE_FROM_HOUR = 9;
const SOCIABLE_UNTIL_HOUR = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Someone who wrote this recently is in the middle of something. */
const PERSON_QUIET_MS = 30 * 60 * 1000;
/** Far enough back to hold three messages at the slowest pace, and who answered them. */
const HISTORY_MS = 60 * DAY_MS;

export type UnaskedChat = {
  botId: string;
  spaceId: string;
  userId: string;
  threadId: string;
};

export type PersonState = {
  /** Their unasked turns, newest first. */
  history: UnaskedTry[];
  /** When they last wrote in each chat. */
  lastWroteAt: Map<string, Date>;
};

/**
 * Whether it is a fair hour to message someone. Without a saved timezone, the server's own is
 * the best guess: a self-hosted server is usually the person's own computer.
 */
function isSociableHour(now: Date, timeZone: string | null | undefined): boolean {
  const hourIn = (zone: string | undefined) =>
    Number(
      new Intl.DateTimeFormat("en-US", {
        hour: "2-digit",
        hourCycle: "h23",
        timeZone: zone,
      }).format(now),
    );
  let hour: number;
  try {
    hour = hourIn(timeZone || undefined);
  } catch {
    hour = hourIn(undefined);
  }
  return hour >= SOCIABLE_FROM_HOUR && hour < SOCIABLE_UNTIL_HOUR;
}

/** What limits writing to this person now, or null when nothing may be sent to them. */
export async function reachablePerson(
  prisma: PrismaClient,
  userId: string,
  now: Date,
): Promise<PersonState | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  if (!isSociableHour(now, user?.timezone)) return null;
  const since = new Date(now.getTime() - HISTORY_MS);
  const written = await prisma.run.groupBy({
    by: ["threadId"],
    where: { userId, trigger: { in: [...PERSON_RUN_TRIGGERS] }, createdAt: { gt: since } },
    _max: { createdAt: true },
  });
  const lastWroteAt = new Map(written.map((row) => [row.threadId, row._max.createdAt!]));
  const quietSince = now.getTime() - PERSON_QUIET_MS;
  if ([...lastWroteAt.values()].some((at) => at.getTime() > quietSince)) return null;
  const runs = await prisma.run.findMany({
    where: {
      userId,
      clientNonce: { startsWith: `${STRATEGIC_INITIATIVE_NONCE_PREFIX}:` },
      createdAt: { gt: since },
    },
    select: { id: true, threadId: true, status: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
  const said = runs.length
    ? await prisma.message.findMany({
        where: {
          threadId: { in: [...new Set(runs.map((run) => run.threadId))] },
          runId: { in: runs.map((run) => run.id) },
          role: "bot",
        },
        select: { runId: true },
      })
    : [];
  const messaged = new Set(said.map((message) => message.runId));
  const history = runs.map((run) => ({ ...run, messaged: messaged.has(run.id) }));
  return personHasRoom(history, now) ? { history, lastWroteAt } : null;
}

/** Queues one run nobody asked for, unless the chat has become busy or already has it. */
export async function queueUnaskedRun(
  deps: { prisma: PrismaClient; now: Date },
  chat: UnaskedChat,
  { eligible, nonce, prompt }: { eligible: Prisma.BotWhereInput; nonce: string; prompt: string },
): Promise<string | null> {
  try {
    return await deps.prisma.$transaction(async (tx) => {
      // Match the thread-before-bot lock order used by message creation. Recheck after
      // the lock so concurrent sweeps and a user starting work cannot race this claim.
      await tx.$queryRaw`SELECT id FROM threads WHERE id = ${chat.threadId} FOR UPDATE`;
      const stillEligible = await tx.bot.findFirst({
        where: {
          id: chat.botId,
          ...eligible,
          space: {
            deletingAt: null,
            pausedAt: null,
            memberships: { some: { userId: chat.userId } },
          },
        },
        select: { id: true },
      });
      if (!stillEligible) return null;
      const existing = await tx.run.findUnique({
        where: { spaceId_clientNonce: { spaceId: chat.spaceId, clientNonce: nonce } },
        select: { id: true },
      });
      if (existing) return null;
      const owner = { spaceId: chat.spaceId, botId: chat.botId, userId: chat.userId };
      const task = await tx.task.create({
        data: { ...owner, threadId: chat.threadId, prompt, status: "queued" },
      });
      const run = await tx.run.create({
        data: {
          ...owner,
          threadId: chat.threadId,
          taskId: task.id,
          status: "queued",
          trigger: "routine",
          clientNonce: nonce,
          // The pace is measured on the sweep's clock.
          createdAt: deps.now,
        },
        select: { id: true },
      });
      return run.id;
    }, THREAD_LOCK_TRANSACTION_OPTIONS);
  } catch (error) {
    if (isUniqueViolation(error)) return null;
    throw error;
  }
}
