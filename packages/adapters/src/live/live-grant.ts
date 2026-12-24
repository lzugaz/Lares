import { LIVE_TTL_MS, liveSessionActive, WORKING_RUN_STATUSES } from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { liveRunsWhere } from "@lares/db";

export interface LiveGrantScope {
  sessionId: string;
  userId: string;
  botId: string;
  threadId: string;
}

/**
 * Starts the grant for one bot on one device. A person has one at a time, so starting ends any
 * other.
 */
export async function startLiveSession(
  prisma: PrismaClient,
  input: {
    spaceId: string;
    userId: string;
    botId: string;
    threadId: string;
    deviceId: string;
  },
) {
  const now = new Date();
  // Interactive: a batch transaction cannot carry the caller's database context.
  return prisma.$transaction(async (tx) => {
    await tx.liveSession.updateMany({
      where: { userId: input.userId, endedAt: null },
      data: { endedAt: now },
    });
    return tx.liveSession.create({
      data: {
        ...input,
        lastActiveAt: now,
        expiresAt: new Date(now.getTime() + LIVE_TTL_MS),
      },
    });
  });
}

/** The session when it still grants anything to exactly this person, bot and chat. */
export async function activeLiveSession(prisma: PrismaClient, scope: LiveGrantScope) {
  const session = await prisma.liveSession.findFirst({
    where: {
      id: scope.sessionId,
      userId: scope.userId,
      botId: scope.botId,
      threadId: scope.threadId,
    },
  });
  return session && liveSessionActive(session) ? session : null;
}

/**
 * Extends the session while the app is running. False once the session is over, for good. A bot
 * working on a spoken request also keeps it from idling out.
 */
export async function renewLiveSession(
  prisma: PrismaClient,
  owner: { userId: string; spaceId: string },
  sessionId: string,
): Promise<boolean> {
  const where = { id: sessionId, userId: owner.userId, spaceId: owner.spaceId };
  const session = await prisma.liveSession.findFirst({ where });
  if (!session || !liveSessionActive(session)) return false;
  const working = await prisma.run.findFirst({
    where: {
      threadId: session.threadId,
      status: { in: [...WORKING_RUN_STATUSES] },
      ...liveRunsWhere(sessionId),
    },
    select: { id: true },
  });
  const renewed = await prisma.liveSession.updateMany({
    where: { ...where, endedAt: null },
    data: {
      expiresAt: new Date(Date.now() + LIVE_TTL_MS),
      ...(working ? { lastActiveAt: new Date() } : {}),
    },
  });
  return renewed.count === 1;
}

/** Speech and granted actions keep the session from idling out. */
export async function touchLiveSession(prisma: PrismaClient, sessionId: string): Promise<void> {
  await prisma.liveSession.updateMany({
    where: { id: sessionId, endedAt: null },
    data: { lastActiveAt: new Date() },
  });
}

/** Revokes the grant. Returns the ended session, or null when it was not this person's. */
export async function endLiveSession(
  prisma: PrismaClient,
  owner: { userId: string; spaceId: string },
  sessionId: string,
) {
  const where = { id: sessionId, userId: owner.userId, spaceId: owner.spaceId };
  const session = await prisma.liveSession.findFirst({ where });
  if (!session) return null;
  await prisma.liveSession.updateMany({
    where: { ...where, endedAt: null },
    data: { endedAt: new Date() },
  });
  return session;
}
