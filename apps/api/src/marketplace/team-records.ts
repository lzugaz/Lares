import type { Actor } from "@lares/contracts";
import { BOT_TEAM_IMPORT_KEY_PREFIX, GROUP_MEMBER_MIN } from "@lares/contracts";
import type { Prisma } from "@lares/db";
import { readJsonColumn } from "@lares/db";
import * as z from "zod";

/**
 * An installed team is its bots' import records: source `team`, the lead under the team's import
 * key, each other member under `<key>/<member>`, and all of them naming the group chat.
 */
export const TEAM_SOURCE = "team";

const TeamRecordSchema = z.object({ groupId: z.string(), lead: z.boolean() });

export function teamKey(teamId: string, memberId?: string): string {
  return `${BOT_TEAM_IMPORT_KEY_PREFIX}${teamId}${memberId ? `/${memberId}` : ""}`;
}

export function teamRecord(groupId: string, lead: boolean) {
  return { mcpServers: [], groupId, lead };
}

function readRecord(row: { id: string; created: unknown }) {
  return readJsonColumn(
    TeamRecordSchema,
    row.created,
    { table: "agent_imports", column: "created", id: row.id },
    { fallback: { groupId: "", lead: false } },
  );
}

type Db = Pick<Prisma.TransactionClient, "agentImport" | "chatGroup">;

/** The group chat of each of these teams the person has installed and can still open. */
export async function installedTeamGroups(
  db: Db,
  actor: Actor,
  teamIds: string[],
): Promise<Map<string, string>> {
  const records = await db.agentImport.findMany({
    where: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      source: TEAM_SOURCE,
      importKey: { in: teamIds.map((id) => teamKey(id)) },
    },
    select: { id: true, importKey: true, created: true },
  });
  if (!records.length) return new Map();
  const groups = await db.chatGroup.findMany({
    where: {
      id: { in: records.map((row) => readRecord(row).groupId) },
      spaceId: actor.spaceId,
      archivedAt: null,
    },
    select: { id: true, members: { select: { bot: { select: { archivedAt: true } } } } },
  });
  const open = new Set(
    groups
      .filter(
        (group) =>
          group.members.filter((member) => member.bot.archivedAt === null).length >=
          GROUP_MEMBER_MIN,
      )
      .map((group) => group.id),
  );
  return new Map(
    records.flatMap((row) => {
      const { groupId } = readRecord(row);
      const teamId = row.importKey!.slice(BOT_TEAM_IMPORT_KEY_PREFIX.length);
      return open.has(groupId) ? [[teamId, groupId] as const] : [];
    }),
  );
}

/** The bots an install made, lead first, whether or not the team still opens. */
export async function teamInstallBots(
  db: Db,
  actor: Actor,
  teamId: string,
): Promise<{ groupId: string; botIds: string[] } | null> {
  const records = await db.agentImport.findMany({
    where: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      source: TEAM_SOURCE,
      OR: [{ importKey: teamKey(teamId) }, { importKey: { startsWith: `${teamKey(teamId)}/` } }],
    },
    select: { id: true, botId: true, created: true },
  });
  const rows = records.map((row) => ({ botId: row.botId, ...readRecord(row) }));
  const lead = rows.find((row) => row.lead);
  if (!lead) return null;
  const botIds = rows
    .filter((row) => row.groupId === lead.groupId)
    .sort((left, right) => Number(right.lead) - Number(left.lead))
    .map((row) => row.botId);
  return { groupId: lead.groupId, botIds };
}

/** Frees the team's keys for a new install; the earlier bots keep their records, and their lead. */
export async function releaseTeamKeys(db: Db, actor: Actor, teamId: string): Promise<void> {
  await db.agentImport.updateMany({
    where: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      source: TEAM_SOURCE,
      OR: [{ importKey: teamKey(teamId) }, { importKey: { startsWith: `${teamKey(teamId)}/` } }],
    },
    data: { importKey: null },
  });
}

/**
 * The member an installed team's chat talks to when a message names nobody. Any member of the
 * space writing there reaches the same lead.
 */
export async function teamLeadBotId(
  db: Pick<Db, "agentImport">,
  actor: Pick<Actor, "spaceId">,
  groupId: string,
  memberBotIds: string[],
): Promise<string | undefined> {
  const records = await db.agentImport.findMany({
    where: { spaceId: actor.spaceId, source: TEAM_SOURCE, botId: { in: memberBotIds } },
    select: { id: true, botId: true, created: true },
  });
  return records.find((row) => {
    const record = readRecord(row);
    return record.lead && record.groupId === groupId;
  })?.botId;
}
