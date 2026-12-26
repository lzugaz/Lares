import type { CheckInLevel } from "@lares/contracts";
import type { Prisma, PrismaClient } from "@lares/db";
import {
  isUniqueViolation,
  STRATEGIC_INITIATIVE_NONCE_PREFIX,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@lares/db";

// Unasked messages arrive in waking hours; a due check-in waits for the next sweep inside them.
const SOCIABLE_FROM_HOUR = 9;
const SOCIABLE_UNTIL_HOUR = 20;

type UnaskedBot = {
  id: string;
  spaceId: string;
  userId: string;
  thread: { id: string } | null;
};

/** Whether it is a fair hour to message someone. Without a saved timezone any hour may be. */
export function isSociableHour(now: Date, timeZone: string | null | undefined): boolean {
  if (!timeZone) return true;
  let hour: number;
  try {
    hour = Number(
      new Intl.DateTimeFormat("en-US", { hour: "2-digit", hourCycle: "h23", timeZone }).format(now),
    );
  } catch {
    return true;
  }
  return hour >= SOCIABLE_FROM_HOUR && hour < SOCIABLE_UNTIL_HOUR;
}

/** Whether this person can be messaged unasked now: a member still, and awake. */
export async function reachableNow(
  prisma: PrismaClient,
  bot: { spaceId: string; userId: string },
  now: Date,
): Promise<boolean> {
  const [membership, user] = await Promise.all([
    prisma.spaceMember.findUnique({
      where: { spaceId_userId: { spaceId: bot.spaceId, userId: bot.userId } },
      select: { id: true },
    }),
    prisma.user.findUnique({ where: { id: bot.userId }, select: { timezone: true } }),
  ]);
  return Boolean(membership) && isSociableHour(now, user?.timezone);
}

/** Bots whose last unasked run is at least their own level's interval ago; other levels are out. */
export function quietLongEnough(
  now: Date,
  intervals: Partial<Record<CheckInLevel, number>>,
): Prisma.BotWhereInput[] {
  return Object.entries(intervals).map(([checkInLevel, interval]) => ({
    checkInLevel,
    runs: {
      none: {
        clientNonce: { startsWith: `${STRATEGIC_INITIATIVE_NONCE_PREFIX}:` },
        createdAt: { gt: new Date(now.getTime() - interval) },
      },
    },
  }));
}

/** Queues one run nobody asked for, unless the bot has become busy or already has it. */
export async function queueUnaskedRun(
  deps: { prisma: PrismaClient },
  bot: UnaskedBot,
  { eligible, nonce, prompt }: { eligible: Prisma.BotWhereInput; nonce: string; prompt: string },
): Promise<string | null> {
  try {
    return await deps.prisma.$transaction(async (tx) => {
      // Match the thread-before-bot lock order used by message creation. Recheck after
      // the lock so concurrent sweeps and a user starting work cannot race this claim.
      await tx.$queryRaw`SELECT id FROM threads WHERE id = ${bot.thread!.id} FOR UPDATE`;
      const stillEligible = await tx.bot.findFirst({
        where: {
          id: bot.id,
          ...eligible,
          space: {
            deletingAt: null,
            pausedAt: null,
            memberships: { some: { userId: bot.userId } },
          },
        },
        select: { id: true },
      });
      if (!stillEligible) return null;
      const existing = await tx.run.findUnique({
        where: { spaceId_clientNonce: { spaceId: bot.spaceId, clientNonce: nonce } },
        select: { id: true },
      });
      if (existing) return null;
      const task = await tx.task.create({
        data: {
          spaceId: bot.spaceId,
          botId: bot.id,
          threadId: bot.thread!.id,
          userId: bot.userId,
          prompt,
          status: "queued",
        },
      });
      const run = await tx.run.create({
        data: {
          spaceId: bot.spaceId,
          botId: bot.id,
          threadId: bot.thread!.id,
          taskId: task.id,
          userId: bot.userId,
          status: "queued",
          trigger: "routine",
          clientNonce: nonce,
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
