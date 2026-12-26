import type { Actor, Bot } from "@lares/contracts";
import { FIRST_BOT_SPAWN_KEY, initialBotMemory } from "@lares/contracts";
import { MESSAGING_EMAIL_SUFFIX } from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { BotCreationLockedError, claimAssistant, createRepos, isUniqueViolation } from "@lares/db";
import { getLogger } from "@lares/logging";
import { startHourlySweep } from "../http/hourly-sweep.js";
import { ASSISTANT_BOT } from "./first-bot.js";
import {
  FIRST_BOT_PROFILE,
  isStockAssistantInstructions,
  LEGACY_ASSISTANT_NAME,
} from "./first-bot.prompt.js";

const BATCH = 100;

type AssistantBackfillDeps = {
  prisma: PrismaClient;
  createBot: (actor: Actor, input: typeof ASSISTANT_BOT) => Promise<Bot>;
};

/** At startup and hourly, so accounts the previous release made during a deploy are served too. */
export function startAccountAssistantBackfill(prisma: PrismaClient) {
  return startHourlySweep(
    accountAssistantSweep({ prisma, createBot: createRepos(prisma).createBot }),
    (error) => getLogger().error("account assistant backfill failed", error),
  );
}

/**
 * Gives every account that was never given an assistant its one: the Assistant it started with,
 * or else its own bot of that name, else a new one set up as a new account's. It only adds a bot;
 * nothing runs, is scheduled or is posted. An account that deleted its Assistant gets none, and a
 * new account with nothing in sight is left to its first load, which also greets it.
 */
export function accountAssistantSweep(deps: AssistantBackfillDeps) {
  return async (signal?: AbortSignal): Promise<void> => {
    let after = "";
    while (!signal?.aborted) {
      const users = await deps.prisma.user.findMany({
        where: {
          id: { gt: after },
          assistant: null,
          deactivatedAt: null,
          // A chat-app sender's stand-in user is not an account.
          NOT: { email: { endsWith: MESSAGING_EMAIL_SUFFIX } },
        },
        select: { id: true, email: true },
        orderBy: { id: "asc" },
        take: BATCH,
      });
      for (const user of users) {
        if (signal?.aborted) return;
        // One account that cannot be served must not hold back the rest; the next sweep retries.
        await giveAssistant(deps, user).catch((error: unknown) => {
          // A first load or another server gave it one meanwhile.
          if (!isUniqueViolation(error)) getLogger().error("account assistant", error);
        });
      }
      if (users.length < BATCH) return;
      after = users.at(-1)!.id;
    }
  };
}

async function giveAssistant(
  deps: AssistantBackfillDeps,
  user: { id: string; email: string },
): Promise<void> {
  const memberships = await deps.prisma.spaceMember.findMany({
    where: { userId: user.id, space: { deletingAt: null } },
    select: { space: { select: { id: true, isDefault: true, createdByUserId: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  // The person's own default Space first, then others they made, then ones they joined.
  const rank = (space: (typeof memberships)[number]["space"]) =>
    space.createdByUserId !== user.id ? 2 : space.isDefault ? 0 : 1;
  const spaceIds = memberships
    .map((membership) => membership.space)
    .sort((a, b) => rank(a) - rank(b))
    .map((space) => space.id);
  if (!spaceIds.length) return;
  const startedWith = await startingAssistantId(deps.prisma, user.id, spaceIds);
  if (startedWith) {
    await claimAssistant(deps.prisma, user.id, startedWith);
    await deps.prisma.bot.updateMany({
      where: { id: startedWith, name: LEGACY_ASSISTANT_NAME },
      data: { name: FIRST_BOT_PROFILE.name },
    });
    return;
  }
  if (await deletedAssistant(deps.prisma, user.id, spaceIds)) return;
  const inSight = { where: { spaceId: { in: spaceIds } }, select: { id: true } } as const;
  const history = await Promise.all([
    deps.prisma.bot.findFirst(inSight),
    deps.prisma.chatGroup.findFirst(inSight),
    deps.prisma.botDeletion.findFirst(inSight),
  ]);
  if (!history.some(Boolean)) return;
  for (const spaceId of spaceIds) {
    try {
      await deps.createBot(
        { userId: user.id, spaceId, email: user.email, isDeploymentOwner: false },
        ASSISTANT_BOT,
      );
      return;
    } catch (error) {
      // The owner bars members from creating bots here; try their next Space.
      if (!(error instanceof BotCreationLockedError)) throw error;
    }
  }
}

/**
 * The account's Assistant: the one it started with, renamed or not, else its own bot of that
 * name. The first bot of earlier releases was a blank Chief with the same key, so the key alone
 * is not enough: any trace of the assistant's profile counts. An archived bot is passed over,
 * since the role would leave the account with no assistant in sight.
 */
async function startingAssistantId(
  prisma: PrismaClient,
  userId: string,
  spaceIds: string[],
): Promise<string | null> {
  const bots = await prisma.bot.findMany({
    where: {
      userId,
      spaceId: { in: spaceIds },
      archivedAt: null,
      OR: [
        { spawnKey: FIRST_BOT_SPAWN_KEY },
        { name: { equals: LEGACY_ASSISTANT_NAME, mode: "insensitive" } },
      ],
    },
    select: {
      id: true,
      name: true,
      spawnKey: true,
      description: true,
      instructions: true,
      memoryDocuments: { where: { scope: "bot", path: "MEMORY.md" }, select: { content: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const seed = initialBotMemory(LEGACY_ASSISTANT_NAME).trim();
  const found =
    bots.find(
      (bot) =>
        bot.spawnKey === FIRST_BOT_SPAWN_KEY &&
        (bot.name === LEGACY_ASSISTANT_NAME ||
          bot.description === FIRST_BOT_PROFILE.description ||
          isStockAssistantInstructions(bot.instructions) ||
          bot.memoryDocuments.some((doc) => doc.content.split("\n")[0] === seed)),
    ) ?? bots.find((bot) => bot.name.toLowerCase() === LEGACY_ASSISTANT_NAME.toLowerCase());
  return found?.id ?? null;
}

/**
 * Whether the person deleted their Assistant. A deletion keeps only the name, so one renamed
 * first is known by the memory it left behind; renamed and deleted with its memory, it cannot
 * be told from any other bot.
 */
async function deletedAssistant(
  prisma: PrismaClient,
  userId: string,
  spaceIds: string[],
): Promise<boolean> {
  const spaceId = { in: spaceIds };
  const named = await prisma.botDeletion.findFirst({
    where: { spaceId, deletedByUserId: userId, name: LEGACY_ASSISTANT_NAME },
    select: { id: true },
  });
  if (named) return true;
  // Content is encrypted at rest, so the heading is checked here rather than in the query.
  const archived = await prisma.memoryDocument.findMany({
    where: {
      spaceId,
      userId,
      scope: "user",
      path: { startsWith: "Archived bots/", endsWith: "/MEMORY.md" },
    },
    select: { content: true },
  });
  const seed = initialBotMemory(LEGACY_ASSISTANT_NAME).trim();
  return archived.some((doc) => doc.content.split("\n")[0] === seed);
}
