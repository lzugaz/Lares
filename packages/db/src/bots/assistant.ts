import { ASSISTANT_AVATAR, isAssistantAvatar, parseBotAvatarValue } from "@lares/contracts";
import { ClientError } from "@lares/core";
import type { Prisma, PrismaClient } from "../database/client.js";
import { chooseBotAvatar } from "./bot-avatar-choice.js";

type AssistantClient = Pick<PrismaClient | Prisma.TransactionClient, "accountAssistant">;

/** The bot that is this account's personal assistant, whether or not it still exists. */
export async function assistantBotId(db: AssistantClient, userId: string): Promise<string | null> {
  const row = await db.accountAssistant.findUnique({
    where: { userId },
    select: { botId: true },
  });
  return row?.botId ?? null;
}

/**
 * Makes `botId` the account's assistant, unless the account was ever given one. It takes the
 * assistant's look, except over a picture its person uploaded.
 */
export async function claimAssistant(prisma: PrismaClient, userId: string, botId: string) {
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.accountAssistant.createMany({
      data: [{ userId, botId }],
      skipDuplicates: true,
    });
    if (count) await wearAssistantLook(tx, botId);
  });
}

/**
 * Passes the role from one of the person's bots to another. The one that had it gives the
 * assistant's look back; the new one takes it, except over a picture its person uploaded.
 */
export async function moveAssistant(
  prisma: PrismaClient,
  userId: string,
  fromBotId: string,
  toBotId: string,
) {
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.accountAssistant.updateMany({
      where: { userId, botId: fromBotId },
      data: { botId: toBotId },
    });
    if (!count) return;
    await tx.bot.updateMany({
      where: { id: fromBotId, color: ASSISTANT_AVATAR },
      data: { color: chooseBotAvatar([], undefined).color },
    });
    await wearAssistantLook(tx, toBotId);
  });
}

async function wearAssistantLook(tx: Prisma.TransactionClient, botId: string) {
  const { color } = await tx.bot.findUniqueOrThrow({
    where: { id: botId },
    select: { color: true },
  });
  if (parseBotAvatarValue(color).kind === "image") return;
  await tx.bot.update({ where: { id: botId }, data: { color: ASSISTANT_AVATAR } });
}

/**
 * Refuses a change of the assistant's look, and the assistant's character on any other bot. The
 * stored look says which bot is which, so a teammate's write is judged without reading the
 * owner's private assistant row.
 */
export async function assertAvatarChange(
  db: Pick<PrismaClient | Prisma.TransactionClient, "bot">,
  botId: string,
  next: string,
) {
  const bot = await db.bot.findUnique({ where: { id: botId }, select: { color: true } });
  if (!bot || bot.color === next) return;
  if (isAssistantAvatar(bot.color)) {
    throw new ClientError("BAD_REQUEST", "Your assistant's look can't be changed.");
  }
  if (isAssistantAvatar(next)) {
    throw new ClientError("BAD_REQUEST", "That character belongs to the personal assistant.");
  }
}

/** The assistant leads the pinned bots if it is pinned, else the rest; other order is kept. */
export function assistantFirst<T extends { id: string; pinned: boolean }>(
  bots: readonly T[],
  assistantId: string | null,
): T[] {
  const assistant = bots.find((bot) => bot.id === assistantId);
  if (!assistant) return [...bots];
  const others = bots.filter((bot) => bot !== assistant);
  const at = assistant.pinned ? 0 : others.filter((bot) => bot.pinned).length;
  return [...others.slice(0, at), assistant, ...others.slice(at)];
}
