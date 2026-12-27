import { archiveBot } from "@lares/adapters";
import type { AccountExportRecord, Actor } from "@lares/contracts";
import { isAssistantAvatar, isEmptyBotMemory } from "@lares/contracts";
import { assistantBotId, claimAssistant, moveAssistant, runAsSystem } from "@lares/db";
import {
  FIRST_BOT_PROFILE,
  isStockAssistantInstructions,
  LEGACY_ASSISTANT_NAME,
} from "./first-bot.prompt.js";

/**
 * How surely an exported bot was its owner's assistant: 2 when the export says so, 1 when only
 * its profile does, as in an export made before accounts had one, 0 when it was not.
 */
export function assistantEvidence(record: Extract<AccountExportRecord, { type: "bot" }>): number {
  if (record.archivedAt) return 0;
  if (record.assistant || isAssistantAvatar(record.color)) return 2;
  return record.description === FIRST_BOT_PROFILE.description ||
    isStockAssistantInstructions(record.instructions)
    ? 1
    : 0;
}

/**
 * Gives an imported assistant the role. A new account already holds one it was given; while the
 * person has done nothing with that one it is archived, so nothing is lost. One they have used
 * or deleted stays their choice, and the imported bot stays an ordinary one.
 */
export async function handOverAssistant(
  deps: Parameters<typeof archiveBot>[0],
  actor: Actor,
  importedBotId: string,
): Promise<void> {
  const { prisma } = deps;
  await runAsSystem("account import hands over the assistant", async () => {
    const currentId = await assistantBotId(prisma, actor.userId);
    if (!currentId) return claimAssistant(prisma, actor.userId, importedBotId);
    const current = await prisma.bot.findFirst({
      where: { id: currentId, userId: actor.userId, archivedAt: null },
      include: {
        thread: {
          select: { messages: { where: { role: "user" }, take: 1, select: { id: true } } },
        },
        routines: { take: 1, select: { id: true } },
        groupMembers: { take: 1, select: { groupId: true } },
        memoryDocuments: { where: { scope: "bot" }, select: { path: true, content: true } },
      },
    });
    const untouched =
      current &&
      [FIRST_BOT_PROFILE.name, LEGACY_ASSISTANT_NAME].includes(current.name) &&
      current.description === FIRST_BOT_PROFILE.description &&
      isStockAssistantInstructions(current.instructions) &&
      !current.thread?.messages.length &&
      !current.routines.length &&
      !current.groupMembers.length &&
      current.memoryDocuments.every(isEmptyBotMemory);
    if (!untouched) return;
    await archiveBot(deps, current, {
      operationId: "account-import",
      traceId: "account-import",
      spaceId: current.spaceId,
      userId: actor.userId,
      botId: current.id,
      signal: new AbortController().signal,
    });
    await moveAssistant(prisma, actor.userId, current.id, importedBotId);
  });
}
