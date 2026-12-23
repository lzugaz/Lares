import type { Actor, Bot } from "@lares/contracts";
import { BOT_COLOR_LIST, FIRST_BOT_SPAWN_KEY } from "@lares/contracts";
import type { Prisma, PrismaClient } from "@lares/db";
import { assistantBotId, BotCreationLockedError, isUniqueViolation, runAsSystem } from "@lares/db";
import { bestEffort } from "@lares/logging";
import { FIRST_BOT_PROFILE } from "./first-bot.prompt.js";

/** The first bot's name before the spawn key existed, so one made then is found, never duplicated. */
const LEGACY_FIRST_BOT_NAME = "Chief";

type BotCreate = {
  name: string;
  description: string;
  instructions: string;
  notifyOnFinish: boolean;
  color?: string;
  spawnKey?: string;
  seed?: (tx: Prisma.TransactionClient, botId: string) => Promise<void>;
};

export type FirstBotDeps = {
  prisma: PrismaClient;
  /** Idempotent on spawnKey: a concurrent create of the same key returns the bot that won. */
  createBot: (actor: Actor, input: BotCreate) => Promise<Bot>;
  /** Starts a new bot's intro run, which asks what it is for when a model is set up. */
  introduce: (actor: Actor, bot: Bot) => Promise<void>;
  /** Posts the focus choice while the thread is still idle and no intro run asks instead. */
  promptFocus: (actor: Actor, botId: string) => Promise<void>;
};

/** How the personal assistant is set up, for a new account and an existing one alike. */
export function assistantBot(userId: string): BotCreate {
  return {
    ...FIRST_BOT_PROFILE,
    notifyOnFinish: true,
    color: BOT_COLOR_LIST.find((color) => color.id === "wine")?.hex,
    // In the bot's own transaction: a second assistant for the account rolls its bot back.
    seed: async (tx, botId) => {
      await tx.accountAssistant.create({ data: { userId, botId } });
    },
  };
}

/**
 * The actor's Space's first-run bot. Reuses the one already there; otherwise creates one only for
 * a person who was never given an assistant and none of whose own Spaces has ever held a chat.
 * Bots, groups and deleted bots all count, so a person who archived or deleted their bots, or who
 * adds a Space later, gets an empty Space with a New bot button instead of a new one.
 */
export async function ensureFirstBot(
  deps: FirstBotDeps,
  actor: Actor,
): Promise<{ botId: string | null }> {
  const botId =
    (await existingFirstBot(deps.prisma, actor)) ??
    (await createFirstBot(deps, actor)) ??
    // Another tab or device may have made it between the two reads, so the history found is that bot.
    (await existingFirstBot(deps.prisma, actor));
  return { botId };
}

async function existingFirstBot(prisma: PrismaClient, actor: Actor): Promise<string | null> {
  const assistantId = await assistantBotId(prisma, actor.userId);
  const candidates = await prisma.bot.findMany({
    where: {
      spaceId: actor.spaceId,
      archivedAt: null,
      OR: [
        { spawnKey: FIRST_BOT_SPAWN_KEY },
        { name: LEGACY_FIRST_BOT_NAME },
        ...(assistantId ? [{ id: assistantId }] : []),
      ],
    },
    select: { id: true, spawnKey: true },
    orderBy: { createdAt: "asc" },
  });
  // A first bot made before the spawn key existed is matched by name.
  const found =
    candidates.find((bot) => bot.id === assistantId) ??
    candidates.find((bot) => bot.spawnKey === FIRST_BOT_SPAWN_KEY) ??
    candidates.at(0) ??
    null;
  return found?.id ?? null;
}

async function createFirstBot(deps: FirstBotDeps, actor: Actor): Promise<string | null> {
  if (await assistantBotId(deps.prisma, actor.userId)) return null;
  if (await hasChatHistory(deps.prisma, actor)) return null;
  let bot: Bot;
  try {
    bot = await deps.createBot(actor, {
      ...assistantBot(actor.userId),
      spawnKey: FIRST_BOT_SPAWN_KEY,
    });
  } catch (error) {
    // The owner bars members from creating bots, so the invitee opens the Space as it is.
    if (error instanceof BotCreationLockedError) return null;
    // Another Space's first load gave this account its assistant meanwhile.
    if (isUniqueViolation(error)) return null;
    throw error;
  }
  // Each runs at most once per thread, and in this order: the focus card waits for an intro run
  // that is already committed, so a concurrent call cannot leave both openers. One that is
  // only found is left as it is, since whoever created it greets it.
  await bestEffort("first bot intro run", deps.introduce(actor, bot));
  // A failed card leaves the bot usable; the person can type to it.
  await bestEffort("first bot focus prompt", deps.promptFocus(actor, bot.id));
  return bot.id;
}

/**
 * Whether the person has chatted before. The first bot welcomes a new account, not a new Space: a chat in
 * any Space the person made means they have been here before, so a Space or organization they add
 * later starts empty. Spaces they were invited to do not count, so a new invitee still gets their
 * own first bot. A request sees only its own Space, so this one read looks past it, and only at
 * whether the person's own Spaces hold anything: ids, never content.
 */
export function hasChatHistory(prisma: PrismaClient, actor: Actor): Promise<boolean> {
  return runAsSystem("first bot checks the person's own Spaces for chats", async () => {
    const created = await prisma.space.findMany({
      // Still a member: a Space handed over when they left an organization is no longer theirs to
      // look into, even as a yes or no.
      where: { createdByUserId: actor.userId, memberships: { some: { userId: actor.userId } } },
      select: { id: true },
    });
    const where = { spaceId: { in: [actor.spaceId, ...created.map((space) => space.id)] } };
    const select = { id: true } as const;
    const found = await Promise.all([
      prisma.bot.findFirst({ where, select }),
      prisma.chatGroup.findFirst({ where, select }),
      prisma.botDeletion.findFirst({ where, select }),
    ]);
    return found.some(Boolean);
  });
}
