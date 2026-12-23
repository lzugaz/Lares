import type { AccountExportRecord } from "@lares/contracts";
import { DataTableBotPermissionSchema, DataTableColumnSchema } from "@lares/contracts";
import * as z from "zod";
import type { PrismaClient } from "../database/client.js";
import { readJsonColumn } from "../database/json-column.js";

const PAGE = 200;

type Scope = {
  spaceId: string;
  userId: string;
  /** Owners take the whole Space's shared items; a member only those they or their bots made. */
  owner: boolean;
  botIds: ReadonlySet<string>;
};

const iso = (date: Date) => date.toISOString();
const isoOrNull = (date: Date | null) => date?.toISOString() ?? null;
const Json = z.json();
const JsonObject = z.record(z.string(), Json);

function madeByExporter(scope: Scope) {
  return scope.owner
    ? {}
    : {
        OR: [{ createdByUserId: scope.userId }, { createdByBotId: { in: [...scope.botIds] } }],
      };
}

function creator(
  scope: Scope,
  row: { createdByBotId: string | null; createdByUserId: string | null },
) {
  return {
    createdByBotId:
      row.createdByBotId && scope.botIds.has(row.createdByBotId) ? row.createdByBotId : null,
    createdByExporter: row.createdByUserId === scope.userId,
  };
}

/** Tables with their rows and which bots may use each. */
export async function* tableRecords(
  prisma: PrismaClient,
  scope: Scope,
): AsyncGenerator<AccountExportRecord> {
  const tables = await prisma.dataTable.findMany({
    where: { spaceId: scope.spaceId, ...madeByExporter(scope) },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: {
      botAccess: { orderBy: { botId: "asc" } },
      botLinks: { orderBy: { botId: "asc" } },
    },
  });
  for (const table of tables) {
    const permission = (value: string | null) =>
      DataTableBotPermissionSchema.safeParse(value).data ?? null;
    yield {
      type: "data_table",
      id: table.id,
      name: table.name,
      description: table.description,
      columns: readJsonColumn(
        z.array(DataTableColumnSchema),
        table.columns,
        { table: "data_tables", column: "columns", id: table.id },
        { fallback: [] },
      ),
      defaultBotAccess: permission(table.defaultBotAccess),
      botAccess: table.botAccess.flatMap(({ botId, permission: value }) => {
        const granted = permission(value);
        return granted && scope.botIds.has(botId) ? [{ botId, permission: granted }] : [];
      }),
      linkedBotIds: table.botLinks.flatMap(({ botId }) => (scope.botIds.has(botId) ? [botId] : [])),
      ...creator(scope, table),
      createdAt: iso(table.createdAt),
      updatedAt: iso(table.updatedAt),
    };
    for (let cursor = ""; ; ) {
      const rows = await prisma.dataTableRow.findMany({
        where: { tableId: table.id, id: { gt: cursor } },
        orderBy: { id: "asc" },
        take: PAGE,
      });
      for (const row of rows)
        yield {
          type: "data_table_row",
          id: row.id,
          tableId: table.id,
          values: readJsonColumn(
            JsonObject,
            row.values,
            { table: "data_table_rows", column: "values", id: row.id },
            "reject",
          ),
          createdAt: iso(row.createdAt),
          updatedAt: iso(row.updatedAt),
        };
      if (rows.length < PAGE) break;
      cursor = rows.at(-1)!.id;
    }
  }
}

/** Collections with their records, keys and links. A record's activity log stays behind. */
export async function* collectionRecords(
  prisma: PrismaClient,
  scope: Scope,
): AsyncGenerator<AccountExportRecord> {
  const collections = await prisma.collection.findMany({
    where: {
      spaceId: scope.spaceId,
      AND: [
        { OR: [{ memberUserId: null }, { memberUserId: scope.userId }] },
        madeByExporter(scope),
      ],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: { pins: { where: { userId: scope.userId }, select: { createdAt: true } } },
  });
  for (const collection of collections) {
    yield {
      type: "collection",
      id: collection.id,
      name: collection.name,
      icon: collection.icon,
      iconColor: collection.iconColor,
      kind: collection.kind,
      fields: readJsonColumn(
        Json,
        collection.fields,
        { table: "collections", column: "fields", id: collection.id },
        "reject",
      ),
      views: readJsonColumn(
        Json,
        collection.views,
        { table: "collections", column: "views", id: collection.id },
        "reject",
      ),
      private: collection.memberUserId !== null,
      ...creator(scope, collection),
      pinnedAt: isoOrNull(collection.pins[0]?.createdAt ?? null),
      archivedAt: isoOrNull(collection.archivedAt),
      createdAt: iso(collection.createdAt),
      updatedAt: iso(collection.updatedAt),
    };
    for (let cursor = ""; ; ) {
      const records = await prisma.collectionRecord.findMany({
        where: { collectionId: collection.id, id: { gt: cursor } },
        orderBy: { id: "asc" },
        take: PAGE,
        include: {
          keys: { select: { kind: true, value: true }, orderBy: { id: "asc" } },
          outgoingRelations: { select: { fieldId: true, toRecordId: true } },
        },
      });
      for (const record of records)
        yield {
          type: "collection_record",
          id: record.id,
          collectionId: collection.id,
          values: readJsonColumn(
            JsonObject,
            record.values,
            { table: "collection_records", column: "values", id: record.id },
            "reject",
          ),
          startsAt: isoOrNull(record.startsAt),
          endsAt: isoOrNull(record.endsAt),
          allDay: record.allDay,
          keys: record.keys,
          relations: record.outgoingRelations,
          ...creator(scope, record),
          archivedAt: isoOrNull(record.archivedAt),
          createdAt: iso(record.createdAt),
          updatedAt: iso(record.updatedAt),
        };
      if (records.length < PAGE) break;
      cursor = records.at(-1)!.id;
    }
  }
}

/** The exporter's own choices for a Space that ask, refuse or mute. */
export async function* spaceChoiceRecords(
  prisma: PrismaClient,
  scope: Scope,
): AsyncGenerator<AccountExportRecord> {
  const rules = await prisma.actionApprovalRule.findMany({
    where: {
      spaceId: scope.spaceId,
      createdByUserId: scope.userId,
      effect: { in: ["require_approval", "deny"] },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  for (const rule of rules)
    yield {
      type: "approval_rule",
      effect: rule.effect === "deny" ? "deny" : "require_approval",
      matchKind: rule.matchKind,
      matchValue: rule.matchValue,
    };
  const notifications = await prisma.notificationPreference.findFirst({
    where: { spaceId: scope.spaceId, userId: scope.userId },
  });
  if (notifications)
    yield {
      type: "notification_preference",
      finish: notifications.finish,
      help: notifications.help,
      takeover: notifications.takeover,
    };
}
