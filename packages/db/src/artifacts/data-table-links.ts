import type { BotTable, DataTableColumn, SetTableLinkInput } from "@lares/contracts";
import { DATA_TABLE_LIMITS } from "@lares/contracts";
import { botTablePermission, ClientError } from "@lares/core";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { ThreadEvents } from "../threads/events.js";
import {
  ACCESS,
  lockTable,
  readTableColumns,
  requireTable,
  type TableActor,
} from "./data-tables.js";

export interface LinkedTable {
  id: string;
  name: string;
  description: string | null;
  columns: DataTableColumn[];
}

/**
 * Links a bot to a table as its default place for that kind of data, or unlinks it. A link never
 * grants access: the bot must already be able to edit the table, and a bot links only itself.
 */
export async function setTableLink(
  prisma: PrismaClient,
  actor: TableActor,
  input: SetTableLinkInput,
  events?: Pick<ThreadEvents, "publishSpaceChange">,
): Promise<void> {
  if (actor.botId && actor.botId !== input.botId)
    throw new ClientError("FORBIDDEN", "A bot can only link tables to itself.");
  const key = { tableId: input.tableId, botId: input.botId };
  await prisma.$transaction(async (tx) => {
    await lockTable(tx, input.tableId);
    const { table } = await requireTable(tx, actor, input.tableId, "read");
    const bot = await tx.bot.findFirst({
      where: { id: input.botId, spaceId: actor.spaceId },
      select: { id: true },
    });
    if (!bot) throw new ClientError("NOT_FOUND", "Bot not found");
    if (!input.linked) {
      await tx.dataTableBotLink.deleteMany({ where: key });
      return;
    }
    if (botTablePermission(table.defaultBotAccess, table.botAccess, input.botId) !== "write")
      throw new ClientError("FORBIDDEN", "This bot cannot edit this table. Share it first.");
    const others = await tx.dataTableBotLink.count({
      where: { botId: input.botId, tableId: { not: input.tableId } },
    });
    if (others >= DATA_TABLE_LIMITS.maxLinkedTablesPerBot)
      throw new ClientError(
        "BAD_REQUEST",
        `A bot can have at most ${DATA_TABLE_LIMITS.maxLinkedTablesPerBot} linked tables.`,
      );
    await tx.dataTableBotLink.upsert({ where: { tableId_botId: key }, create: key, update: {} });
  });
  await events?.publishSpaceChange?.(actor.spaceId, "tables");
}

/** The tables a bot can edit, with the ones linked to it marked. */
async function writableTables(prisma: PrismaClient, spaceId: string, botId: string) {
  const tables = await prisma.dataTable.findMany({
    where: { spaceId },
    include: { ...ACCESS.include, botLinks: { where: { botId } } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  return tables.filter(
    (table) => botTablePermission(table.defaultBotAccess, table.botAccess, botId) === "write",
  );
}

/** For a person choosing what to link to one bot. */
export async function listBotTables(
  prisma: PrismaClient,
  actor: TableActor,
  botId: string,
): Promise<BotTable[]> {
  if (actor.botId) throw new ClientError("FORBIDDEN", "Only a person can list a bot's tables.");
  const tables = await writableTables(prisma, actor.spaceId, botId);
  return tables.map((table) => ({
    id: table.id,
    name: table.name,
    linked: table.botLinks.length > 0,
  }));
}

/** A bot's linked tables that it can still edit, oldest link first. */
export async function listLinkedTables(
  prisma: PrismaClient,
  spaceId: string,
  botId: string,
): Promise<LinkedTable[]> {
  const linkedAt = (table: { botLinks: Array<{ createdAt: Date }> }) =>
    table.botLinks[0]?.createdAt.getTime() ?? 0;
  return (await writableTables(prisma, spaceId, botId))
    .filter((table) => table.botLinks.length > 0)
    .sort((a, b) => linkedAt(a) - linkedAt(b))
    .map((table) => ({
      id: table.id,
      name: table.name,
      description: table.description,
      columns: readTableColumns(table.id, table.columns),
    }));
}
