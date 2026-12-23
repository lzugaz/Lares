import type { Prisma, PrismaClient } from "../database/client.js";

type AssistantClient = Pick<PrismaClient | Prisma.TransactionClient, "accountAssistant">;

/** The bot that is this account's personal assistant, whether or not it still exists. */
export async function assistantBotId(db: AssistantClient, userId: string): Promise<string | null> {
  const row = await db.accountAssistant.findUnique({
    where: { userId },
    select: { botId: true },
  });
  return row?.botId ?? null;
}

/** Makes `botId` the account's assistant unless it was ever given one. */
export async function claimAssistant(db: AssistantClient, userId: string, botId: string) {
  await db.accountAssistant.createMany({ data: [{ userId, botId }], skipDuplicates: true });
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
