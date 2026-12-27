import { GROUP_MEMBER_MIN } from "@lares/contracts";
import { BACKGROUND_RUN_TRIGGERS } from "@lares/core";
import type { PrismaClient } from "../database/client.js";
import { Prisma } from "../database/client.js";

/** `agent_imports.source` of a bot installed as part of a ready-made team. */
export const TEAM_SOURCE = "team";

/** Runs a bot's own chat gets without the person having any part in it. */
const UNSEEN_TRIGGERS = ["bot_message", ...BACKGROUND_RUN_TRIGGERS];

/**
 * The installed team's group that stands in the chat list for the bot whose own chat is thread
 * `t`: the bot is still in that open group, the person has not pinned it or filed it in a section,
 * and nothing has run in its own chat (a message to it, a routine, a webhook).
 */
export const teamGroupForThread = Prisma.sql`
  SELECT g.id AS "groupId" FROM bots b
  JOIN agent_imports i ON i."botId" = b.id AND i.source = ${TEAM_SOURCE}
  JOIN chat_groups g ON g.id = i.created->>'groupId'
    AND g."spaceId" = b."spaceId" AND g."archivedAt" IS NULL
  JOIN chat_group_members own ON own."groupId" = g.id AND own."botId" = b.id
  WHERE b.id = COALESCE(t."botId", t."memberBotId")
    AND NOT b.pinned AND b."sectionId" IS NULL
    AND (SELECT count(*) FROM chat_group_members gm JOIN bots m ON m.id = gm."botId"
      WHERE gm."groupId" = g.id AND m."archivedAt" IS NULL) >= ${GROUP_MEMBER_MIN}
    AND NOT EXISTS (SELECT 1 FROM runs r WHERE r."threadId" = t.id
      AND r.trigger NOT IN (${Prisma.join(UNSEEN_TRIGGERS)}))
  LIMIT 1`;

/** Read with a bot so only team members cost the query below. */
export const teamRecordSelect = {
  where: { source: TEAM_SOURCE },
  select: { id: true },
  take: 1,
} satisfies Prisma.Bot$agentImportsArgs;

/** By thread, the group each of these bot chats is listed under instead of having its own row. */
export async function teamGroupsByThread(
  prisma: PrismaClient,
  bots: Array<{ thread: { id: string } | null; agentImports?: unknown[] }>,
): Promise<Map<string, string>> {
  const threadIds = bots.flatMap((bot) =>
    bot.thread && bot.agentImports?.length ? [bot.thread.id] : [],
  );
  if (threadIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<Array<{ threadId: string; groupId: string }>>`
    SELECT t.id AS "threadId", team."groupId" FROM threads t
    CROSS JOIN LATERAL (${teamGroupForThread}) team
    WHERE t.id = ANY(${threadIds}::text[])`;
  return new Map(rows.map((row) => [row.threadId, row.groupId]));
}
