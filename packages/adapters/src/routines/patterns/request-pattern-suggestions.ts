import type { JobPublisher } from "@lares/adapter-kit";
import { ACTIVE_RUN_STATUSES } from "@lares/core";
import type { Prisma, PrismaClient } from "@lares/db";
import {
  isPrivateBot,
  isUniqueViolation,
  memberHasModelAccess,
  routineVisibleWhere,
  STRATEGIC_INITIATIVE_NONCE_PREFIX,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@lares/db";
import { wakeRun } from "../../runs/wakeups/wake-run.js";
import { requestPatternPrompt } from "./request-pattern.prompt.js";
import type { RequestPattern } from "./request-patterns.js";
import { findRequestPatterns, PATTERN_WINDOW_DAYS, samePattern } from "./request-patterns.js";

const DAY_MS = 24 * 60 * 60 * 1000;
// One suggestion per chat a week, and never on a day the bot already checked in unprompted.
const SUGGESTION_COOLDOWN_MS = 7 * DAY_MS;
const MAX_REQUESTS_SCANNED = 500;
const PATTERN_NONCE_PREFIX = `${STRATEGIC_INITIATIVE_NONCE_PREFIX}:pattern`;

function patternNonce(threadId: string, signature: readonly string[]): string {
  return `${PATTERN_NONCE_PREFIX}:${threadId}:${signature.join("-")}`;
}

function earlierSignatures(threadId: string, nonces: readonly (string | null)[]): string[][] {
  const head = `${PATTERN_NONCE_PREFIX}:${threadId}:`;
  return nonces
    .filter((nonce): nonce is string => Boolean(nonce?.startsWith(head)))
    .map((nonce) => nonce.slice(head.length).split("-"));
}

/**
 * A chat is only ever analysed for the one person who can read it: a member's private chat, or
 * a shared chat of a Space with a single member. In a shared chat of several members one
 * person's habits would be announced to the rest, so those are skipped.
 */
function patternBotEligibility(now: Date): Prisma.BotWhereInput {
  return {
    archivedAt: null,
    dailyCheckIns: true,
    checkInLevel: { not: "less" },
    space: { deletingAt: null, pausedAt: null },
    runs: {
      none: {
        OR: [
          { status: { in: [...ACTIVE_RUN_STATUSES] } },
          {
            clientNonce: { startsWith: `${STRATEGIC_INITIATIVE_NONCE_PREFIX}:` },
            createdAt: { gt: new Date(now.getTime() - DAY_MS) },
          },
        ],
      },
    },
  };
}

type Candidate = {
  threadId: string;
  botId: string;
  spaceId: string;
  userId: string;
  private: boolean;
};

async function candidateThreads(
  prisma: PrismaClient,
  now: Date,
  cursor: string | undefined,
  pageSize: number,
) {
  const bot = patternBotEligibility(now);
  return prisma.thread.findMany({
    where: {
      ...(cursor ? { id: { gt: cursor } } : {}),
      OR: [
        { botId: { not: null }, bot: { ...bot, conversationMode: "shared" } },
        { memberUserId: { not: null }, memberBot: { ...bot, conversationMode: "private" } },
      ],
    },
    select: {
      id: true,
      spaceId: true,
      memberUserId: true,
      bot: { select: { id: true, userId: true, conversationMode: true } },
      memberBot: { select: { id: true, userId: true, conversationMode: true } },
      space: { select: { memberships: { select: { userId: true }, take: 2 } } },
    },
    orderBy: { id: "asc" },
    take: pageSize,
  });
}

async function nextPattern(
  prisma: PrismaClient,
  candidate: Candidate,
  now: Date,
): Promise<{ pattern: RequestPattern; routines: string[] } | undefined> {
  const earlier = await prisma.run.findMany({
    where: {
      threadId: candidate.threadId,
      clientNonce: { startsWith: `${PATTERN_NONCE_PREFIX}:${candidate.threadId}:` },
    },
    select: { clientNonce: true, createdAt: true },
  });
  if (earlier.some((run) => run.createdAt.getTime() > now.getTime() - SUGGESTION_COOLDOWN_MS))
    return undefined;
  const since = new Date(now.getTime() - PATTERN_WINDOW_DAYS * DAY_MS);
  const [tasks, user] = await Promise.all([
    prisma.task.findMany({
      where: {
        threadId: candidate.threadId,
        userId: candidate.userId,
        createdAt: { gte: since },
        runs: { some: { trigger: "user" } },
      },
      select: { prompt: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: MAX_REQUESTS_SCANNED,
    }),
    prisma.user.findUnique({ where: { id: candidate.userId }, select: { timezone: true } }),
  ]);
  const proposed = earlierSignatures(
    candidate.threadId,
    earlier.map((run) => run.clientNonce),
  );
  const pattern = findRequestPatterns(
    tasks.map((task) => ({ text: task.prompt, at: task.createdAt })),
    { timeZone: user?.timezone },
  ).find((found) => !proposed.some((signature) => samePattern(signature, found.signature)));
  if (!pattern) return undefined;
  const routines = await prisma.routine.findMany({
    where: {
      botId: candidate.botId,
      active: true,
      ...routineVisibleWhere(candidate.userId, candidate.private),
    },
    select: { name: true },
    take: 30,
  });
  return { pattern, routines: routines.map((routine) => routine.name) };
}

async function queuePatternRun(
  prisma: PrismaClient,
  candidate: Candidate,
  found: { pattern: RequestPattern; routines: string[] },
  now: Date,
): Promise<string | null> {
  const nonce = patternNonce(candidate.threadId, found.pattern.signature);
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM threads WHERE id = ${candidate.threadId} FOR UPDATE`;
      const eligible = await tx.bot.findFirst({
        where: { id: candidate.botId, ...patternBotEligibility(now) },
        select: { id: true },
      });
      const existing = await tx.run.findUnique({
        where: { spaceId_clientNonce: { spaceId: candidate.spaceId, clientNonce: nonce } },
        select: { id: true },
      });
      if (!eligible || existing) return null;
      const task = await tx.task.create({
        data: {
          spaceId: candidate.spaceId,
          botId: candidate.botId,
          threadId: candidate.threadId,
          userId: candidate.userId,
          prompt: requestPatternPrompt(found.pattern, found.routines),
          status: "queued",
        },
      });
      const run = await tx.run.create({
        data: {
          spaceId: candidate.spaceId,
          botId: candidate.botId,
          threadId: candidate.threadId,
          taskId: task.id,
          userId: candidate.userId,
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

/**
 * Looks for requests a person keeps repeating and has the bot offer to automate one, once.
 * It rides the daily check-in's run: only ask_user is offered, and the person's answer starts
 * their own turn, where schedule_create makes the routine only after their yes. A pattern is
 * never proposed twice, so a "no" is final.
 */
export async function reconcileRequestPatterns(deps: {
  prisma: PrismaClient;
  jobs: JobPublisher;
  now: Date;
  pageSize: number;
  billingEnabled?: boolean;
}): Promise<number> {
  let queued = 0;
  let cursor: string | undefined;
  for (;;) {
    const threads = await candidateThreads(deps.prisma, deps.now, cursor, deps.pageSize);
    if (threads.length === 0) return queued;
    cursor = threads[threads.length - 1]!.id;
    for (const thread of threads) {
      const bot = thread.bot ?? thread.memberBot;
      const userId = thread.memberUserId ?? bot?.userId;
      const members = thread.space.memberships;
      if (!bot || !userId) continue;
      if (!thread.memberUserId && !(members.length === 1 && members[0]!.userId === userId))
        continue;
      if (
        thread.memberUserId &&
        !(await deps.prisma.spaceMember.findUnique({
          where: { spaceId_userId: { spaceId: thread.spaceId, userId } },
          select: { id: true },
        }))
      )
        continue;
      const candidate: Candidate = {
        threadId: thread.id,
        botId: bot.id,
        spaceId: thread.spaceId,
        userId,
        private: isPrivateBot(bot),
      };
      const found = await nextPattern(deps.prisma, candidate, deps.now);
      if (!found) continue;
      if (deps.billingEnabled && !(await memberHasModelAccess(deps.prisma, candidate))) continue;
      const runId = await queuePatternRun(deps.prisma, candidate, found, deps.now);
      if (!runId) continue;
      queued += 1;
      await wakeRun(deps.jobs, runId);
    }
  }
}
