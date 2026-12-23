import type {
  AddTableColumnInput,
  CreateTableInput,
  DataTable,
  DataTableRow,
  DeleteTableRowsInput,
  ImportTableCsvInput,
  InsertTableRowsInput,
  QueryTableRowsOutput,
  RemoveTableColumnInput,
  SetTableBotAccessInput,
  DataTableBotAccessList,
  DataTableBotPermission,
  DataTableColumn,
  UpdateTableColumnInput,
  UpdateTableInput,
  UpdateTableRowInput,
} from "@lares/contracts";
import {
  CreateTableInput as CreateTableInputSchema,
  QueryTableRowsInput,
  DATA_TABLE_LIMITS,
  DataTableColumnSchema,
} from "@lares/contracts";
import {
  botTablePermission,
  ClientError,
  convertCell,
  csvToTable,
  deriveOptions,
  queryTableRows,
  tableToCsv,
  validateRowValues,
} from "@lares/core";
import * as z from "zod";
import { readJsonColumn } from "../database/json-column.js";
import { createRowId } from "../database/row-id.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { ThreadEvents } from "../threads/events.js";

/** A person (no botId) works with every table in their Space; a bot only with those shared with it. */
export interface TableActor {
  spaceId: string;
  userId?: string | null;
  botId?: string | null;
}

type Events = Pick<ThreadEvents, "publishSpaceChange">;
type Db = PrismaClient | Prisma.TransactionClient;

const ColumnsSchema = z.array(DataTableColumnSchema);

interface TableRecord {
  id: string;
  spaceId: string;
  name: string;
  description: string | null;
  columns: unknown;
  defaultBotAccess: string | null;
  createdByBotId: string | null;
  createdByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
  botAccess: Array<{ botId: string; permission: string }>;
}

export const ACCESS = { include: { botAccess: true } } as const;
const toJson = (value: unknown) => value as Prisma.InputJsonValue;
const notFound = () => new ClientError("NOT_FOUND", "Table not found");

export function readTableColumns(id: string, raw: unknown): DataTableColumn[] {
  return readJsonColumn(ColumnsSchema, raw, { table: "data_tables", column: "columns", id }, { fallback: [] });
}

function permissionOf(actor: TableActor, table: TableRecord): DataTableBotPermission | null {
  if (!actor.botId) return "write";
  return botTablePermission(table.defaultBotAccess, table.botAccess, actor.botId);
}

function toTableDto(table: TableRecord, permission: DataTableBotPermission, rowCount: number): DataTable {
  return {
    id: table.id,
    spaceId: table.spaceId,
    name: table.name,
    description: table.description,
    columns: readTableColumns(table.id, table.columns),
    rowCount,
    permission,
    createdByBotId: table.createdByBotId,
    createdByUserId: table.createdByUserId,
    createdAt: table.createdAt.toISOString(),
    updatedAt: table.updatedAt.toISOString(),
  };
}

function toRowDto(row: { id: string; tableId: string; values: unknown; createdAt: Date; updatedAt: Date }): DataTableRow {
  const values = z.record(z.string(), z.unknown()).safeParse(row.values);
  return {
    id: row.id,
    tableId: row.tableId,
    values: values.success ? values.data : {},
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The one door to a table: a table the actor cannot read does not exist for it. */
export async function requireTable(
  db: Db,
  actor: TableActor,
  tableId: string,
  need: DataTableBotPermission,
): Promise<{ table: TableRecord; columns: DataTableColumn[]; permission: DataTableBotPermission }> {
  const table = await db.dataTable.findFirst({ where: { id: tableId, spaceId: actor.spaceId }, ...ACCESS });
  const permission = table ? permissionOf(actor, table) : null;
  if (!table || !permission) throw notFound();
  if (need === "write" && permission !== "write")
    throw new ClientError("FORBIDDEN", "This table is shared with you as read only.");
  return { table, columns: readTableColumns(table.id, table.columns), permission };
}

export async function listTables(prisma: PrismaClient, actor: TableActor): Promise<DataTable[]> {
  const rows = await prisma.dataTable.findMany({
    where: { spaceId: actor.spaceId },
    ...ACCESS,
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
  });
  const visible = rows.flatMap((table) => {
    const permission = permissionOf(actor, table);
    return permission ? [{ table, permission }] : [];
  });
  const counts = await prisma.dataTableRow.groupBy({
    by: ["tableId"],
    where: { tableId: { in: visible.map(({ table }) => table.id) } },
    _count: { _all: true },
  });
  const countOf = new Map(counts.map((entry) => [entry.tableId, entry._count._all]));
  return visible.map(({ table, permission }) => toTableDto(table, permission, countOf.get(table.id) ?? 0));
}

export async function getTable(prisma: PrismaClient, actor: TableActor, tableId: string): Promise<DataTable> {
  const { table, permission } = await requireTable(prisma, actor, tableId, "read");
  return toTableDto(table, permission, await prisma.dataTableRow.count({ where: { tableId } }));
}

function newColumn(input: Omit<DataTableColumn, "id">): DataTableColumn {
  return { ...input, id: `c${createRowId().slice(-10)}` };
}

/** A column's options and link target must fit its type. */
async function checkedColumn(db: Db, actor: TableActor, tableId: string, column: DataTableColumn): Promise<DataTableColumn> {
  const isSelect = column.type === "select" || column.type === "multi_select";
  if (!isSelect && column.options?.length) throw new ClientError("BAD_REQUEST", `${column.name} cannot have options.`);
  const { options, linkTableId, ...rest } = column;
  const out: DataTableColumn = { ...rest, ...(isSelect ? { options: options ?? [] } : {}) };
  if (column.type !== "link") {
    if (linkTableId) throw new ClientError("BAD_REQUEST", `${column.name} cannot link to a table.`);
    return out;
  }
  const target = linkTableId && linkTableId !== tableId ? linkTableId : tableId;
  await requireTable(db, actor, target, "read");
  return { ...out, linkTableId: target };
}

function checkColumnCount(count: number) {
  if (count > DATA_TABLE_LIMITS.maxColumns)
    throw new ClientError("BAD_REQUEST", `A table can have at most ${DATA_TABLE_LIMITS.maxColumns} columns.`);
}

function checkUniqueNames(columns: readonly DataTableColumn[]) {
  const names = columns.map((column) => column.name.toLowerCase());
  if (new Set(names).size !== names.length)
    throw new ClientError("BAD_REQUEST", "Each column needs its own name.");
}

export async function createTable(
  prisma: PrismaClient,
  actor: TableActor,
  input: CreateTableInput,
  events?: Events,
): Promise<DataTable> {
  const id = createRowId();
  const checkedInput = CreateTableInputSchema.safeParse(input);
  if (!checkedInput.success)
    throw new ClientError("BAD_REQUEST", checkedInput.error.issues[0]?.message ?? "Invalid table");
  const parsed = checkedInput.data;
  checkColumnCount(parsed.columns.length);
  const columns: DataTableColumn[] = [];
  for (const column of parsed.columns)
    columns.push(await checkedColumn(prisma, actor, id, newColumn(column)));
  checkUniqueNames(columns);
  const row = await prisma.dataTable.create({
    data: {
      id,
      spaceId: actor.spaceId,
      name: parsed.name,
      description: parsed.description || null,
      columns: toJson(columns),
      // A table a person makes starts open to all their bots; one a bot makes, to that bot alone.
      defaultBotAccess: actor.botId ? null : "write",
      createdByBotId: actor.botId ?? null,
      createdByUserId: actor.botId ? null : (actor.userId ?? null),
      ...(actor.botId ? { botAccess: { create: { botId: actor.botId, permission: "write" } } } : {}),
    },
    ...ACCESS,
  });
  await events?.publishSpaceChange?.(actor.spaceId, "tables");
  return toTableDto(row, "write", 0);
}

export async function importTableCsv(
  prisma: PrismaClient,
  actor: TableActor,
  input: ImportTableCsvInput,
  events?: Events,
): Promise<DataTable> {
  const parsed = csvToTable(input.csv);
  if ("error" in parsed) throw new ClientError("BAD_REQUEST", parsed.error);
  const columns = parsed.columns.map(newColumn);
  const table = await createTable(
    prisma,
    actor,
    { name: input.name, columns: [] },
    undefined,
  );
  await prisma.dataTable.update({ where: { id: table.id }, data: { columns: toJson(columns) } });
  const now = new Date();
  const rows = parsed.rows.map((values, index) => ({
    id: createRowId(),
    tableId: table.id,
    spaceId: actor.spaceId,
    // Keeps the file's order: ids sort by time of creation, so createdAt is spaced out.
    createdAt: new Date(now.getTime() + index),
    values: toJson(
      Object.fromEntries(Object.entries(values).map(([position, cell]) => [columns[Number(position)]?.id, cell])),
    ),
  }));
  for (let start = 0; start < rows.length; start += 500) {
    await prisma.dataTableRow.createMany({ data: rows.slice(start, start + 500) });
  }
  await events?.publishSpaceChange?.(actor.spaceId, "tables");
  return getTable(prisma, actor, table.id);
}

export async function updateTable(
  prisma: PrismaClient,
  actor: TableActor,
  input: UpdateTableInput,
  events?: Events,
): Promise<DataTable> {
  await requireTable(prisma, actor, input.tableId, "write");
  await prisma.dataTable.update({
    where: { id: input.tableId },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description || null } : {}),
    },
  });
  await events?.publishSpaceChange?.(actor.spaceId, "tables");
  return getTable(prisma, actor, input.tableId);
}

/** Deleting a whole table is for people only; a bot can empty rows, which asks first. */
export async function deleteTable(
  prisma: PrismaClient,
  actor: TableActor,
  tableId: string,
  events?: Events,
): Promise<void> {
  if (actor.botId) throw new ClientError("FORBIDDEN", "Only a person can delete a table.");
  await requireTable(prisma, actor, tableId, "write");
  await prisma.dataTable.delete({ where: { id: tableId } });
  await events?.publishSpaceChange?.(actor.spaceId, "tables");
}

/** Takes the table's row lock so concurrent writers see one another's changes. */
export async function lockTable(tx: Prisma.TransactionClient, tableId: string) {
  await tx.dataTable.update({ where: { id: tableId }, data: { updatedAt: new Date() } });
}

async function rewriteRows(
  tx: Prisma.TransactionClient,
  tableId: string,
  change: (values: Record<string, unknown>) => Record<string, unknown>,
): Promise<number> {
  let changed = 0;
  let cursor: string | undefined;
  for (;;) {
    const page = await tx.dataTableRow.findMany({
      where: { tableId },
      orderBy: { id: "asc" },
      take: 500,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (page.length === 0) return changed;
    for (const row of page) {
      const before = toRowDto(row).values;
      const after = change(before);
      if (JSON.stringify(after) !== JSON.stringify(before)) {
        await tx.dataTableRow.update({ where: { id: row.id }, data: { values: toJson(after) } });
        changed++;
      }
    }
    cursor = page.at(-1)?.id;
  }
}

async function saveColumns(
  prisma: PrismaClient,
  actor: TableActor,
  tableId: string,
  run: (tx: Prisma.TransactionClient, columns: DataTableColumn[]) => Promise<{ columns: DataTableColumn[]; lost?: number }>,
  events?: Events,
): Promise<{ table: DataTable; lost: number }> {
  const lost = await prisma.$transaction(async (tx) => {
    await lockTable(tx, tableId);
    const { columns: current } = await requireTable(tx, actor, tableId, "write");
    const result = await run(tx, current);
    checkColumnCount(result.columns.length);
    checkUniqueNames(result.columns);
    await tx.dataTable.update({ where: { id: tableId }, data: { columns: toJson(result.columns) } });
    return result.lost ?? 0;
  });
  await events?.publishSpaceChange?.(actor.spaceId, "tables");
  return { table: await getTable(prisma, actor, tableId), lost };
}

export function addTableColumn(prisma: PrismaClient, actor: TableActor, input: AddTableColumnInput, events?: Events) {
  const { tableId, ...rest } = input;
  return saveColumns(
    prisma,
    actor,
    tableId,
    async (tx, columns) => ({
      columns: [...columns, await checkedColumn(tx, actor, tableId, newColumn(rest))],
    }),
    events,
  );
}

export function removeTableColumn(prisma: PrismaClient, actor: TableActor, input: RemoveTableColumnInput, events?: Events) {
  return saveColumns(
    prisma,
    actor,
    input.tableId,
    async (tx, columns) => {
      if (!columns.some((column) => column.id === input.columnId))
        throw new ClientError("NOT_FOUND", "Column not found");
      await rewriteRows(tx, input.tableId, ({ [input.columnId]: _removed, ...rest }) => rest);
      return { columns: columns.filter((column) => column.id !== input.columnId) };
    },
    events,
  );
}

/** Renames, edits options, or converts a column. Cells that do not fit the new type are emptied. */
export function updateTableColumn(prisma: PrismaClient, actor: TableActor, input: UpdateTableColumnInput, events?: Events) {
  return saveColumns(
    prisma,
    actor,
    input.tableId,
    async (tx, columns) => {
      const index = columns.findIndex((column) => column.id === input.columnId);
      const before = columns[index];
      if (!before) throw new ClientError("NOT_FOUND", "Column not found");
      const type = input.type ?? before.type;
      const sameType = type === before.type;
      let draft: DataTableColumn = {
        id: before.id,
        name: input.name ?? before.name,
        type,
        options: input.options ?? (sameType ? before.options : undefined),
        linkTableId: input.linkTableId ?? (sameType ? before.linkTableId : undefined),
      };
      const isSelect = type === "select" || type === "multi_select";
      if (isSelect && !draft.options?.length && !sameType) {
        const cells: unknown[] = [];
        await rewriteRows(tx, input.tableId, (values) => {
          cells.push(values[before.id]);
          return values;
        });
        draft = { ...draft, options: deriveOptions(cells) };
      }
      draft = await checkedColumn(tx, actor, input.tableId, draft);
      const columnsAfter = columns.map((column, i) => (i === index ? draft : column));
      const needsRewrite = !sameType || input.options !== undefined;
      let lost = 0;
      if (needsRewrite) {
        await rewriteRows(tx, input.tableId, (values) => {
          if (!(before.id in values)) return values;
          const converted = convertCell(before, draft, values[before.id]);
          if (converted === null) lost++;
          const { [before.id]: _old, ...rest } = values;
          return converted === null ? rest : { ...rest, [before.id]: converted };
        });
      }
      return { columns: columnsAfter, lost };
    },
    events,
  );
}

async function checkLinks(db: Db, actor: TableActor, tableId: string, columns: readonly DataTableColumn[], values: Record<string, unknown>) {
  for (const column of columns) {
    const target = values[column.id];
    if (column.type !== "link" || typeof target !== "string") continue;
    const found = await db.dataTableRow.count({
      where: { id: target, tableId: column.linkTableId ?? tableId, spaceId: actor.spaceId },
    });
    if (!found) throw new ClientError("BAD_REQUEST", `${column.name} points to a row that does not exist.`);
  }
}

function checked(columns: readonly DataTableColumn[], values: Record<string, unknown>) {
  const result = validateRowValues(columns, values);
  if (!result.ok) throw new ClientError("BAD_REQUEST", result.error);
  return result.values;
}

export async function insertTableRows(
  prisma: PrismaClient,
  actor: TableActor,
  input: InsertTableRowsInput,
  events?: Events,
): Promise<DataTableRow[]> {
  const rows = await prisma.$transaction(async (tx) => {
    await lockTable(tx, input.tableId);
    const { columns } = await requireTable(tx, actor, input.tableId, "write");
    const existing = await tx.dataTableRow.count({ where: { tableId: input.tableId } });
    if (existing + input.rows.length > DATA_TABLE_LIMITS.maxRows)
      throw new ClientError("BAD_REQUEST", `A table can have at most ${DATA_TABLE_LIMITS.maxRows} rows.`);
    const created: DataTableRow[] = [];
    const now = Date.now();
    for (const [index, raw] of input.rows.entries()) {
      const values = checked(columns, raw);
      await checkLinks(tx, actor, input.tableId, columns, values);
      const row = await tx.dataTableRow.create({
        data: {
          tableId: input.tableId,
          spaceId: actor.spaceId,
          createdAt: new Date(now + index),
          values: toJson(values),
        },
      });
      created.push(toRowDto(row));
    }
    return created;
  });
  await events?.publishSpaceChange?.(actor.spaceId, "tables");
  return rows;
}

/** Only the cells named change; send null to empty one. */
export async function updateTableRow(
  prisma: PrismaClient,
  actor: TableActor,
  input: UpdateTableRowInput,
  events?: Events,
): Promise<DataTableRow> {
  const row = await prisma.$transaction(async (tx) => {
    await lockTable(tx, input.tableId);
    const { columns } = await requireTable(tx, actor, input.tableId, "write");
    const current = await tx.dataTableRow.findFirst({
      where: { id: input.rowId, tableId: input.tableId, spaceId: actor.spaceId },
    });
    if (!current) throw new ClientError("NOT_FOUND", "Row not found");
    const changes = checked(columns, input.values);
    const emptied = Object.keys(input.values)
      .map((key) => columns.find((column) => column.id === key || column.name.toLowerCase() === key.trim().toLowerCase())?.id)
      .filter((id): id is string => id !== undefined && !(id in changes));
    const merged = { ...toRowDto(current).values, ...changes };
    for (const id of emptied) delete merged[id];
    checked(columns, merged);
    await checkLinks(tx, actor, input.tableId, columns, changes);
    return tx.dataTableRow.update({ where: { id: current.id }, data: { values: toJson(merged) } });
  });
  await events?.publishSpaceChange?.(actor.spaceId, "tables");
  return toRowDto(row);
}

export async function deleteTableRows(
  prisma: PrismaClient,
  actor: TableActor,
  input: DeleteTableRowsInput,
  events?: Events,
): Promise<number> {
  await requireTable(prisma, actor, input.tableId, "write");
  const { count } = await prisma.dataTableRow.deleteMany({
    where: { tableId: input.tableId, spaceId: actor.spaceId, id: { in: input.rowIds } },
  });
  await events?.publishSpaceChange?.(actor.spaceId, "tables");
  return count;
}

async function allRows(prisma: PrismaClient, tableId: string): Promise<DataTableRow[]> {
  const rows = await prisma.dataTableRow.findMany({
    where: { tableId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: DATA_TABLE_LIMITS.maxRows,
  });
  return rows.map(toRowDto);
}

/** Rows come back decrypted and are filtered here, so encrypted cells stay unreadable to SQL. */
export async function queryTableRowsFor(
  prisma: PrismaClient,
  actor: TableActor,
  rawInput: QueryTableRowsInput,
): Promise<QueryTableRowsOutput> {
  const parsedInput = QueryTableRowsInput.safeParse(rawInput);
  if (!parsedInput.success)
    throw new ClientError("BAD_REQUEST", parsedInput.error.issues[0]?.message ?? "Invalid query");
  const input = parsedInput.data;
  const { columns } = await requireTable(prisma, actor, input.tableId, "read");
  let matched: DataTableRow[];
  try {
    matched = queryTableRows(columns, await allRows(prisma, input.tableId), input);
  } catch (error) {
    throw new ClientError("BAD_REQUEST", error instanceof Error ? error.message : "Invalid query");
  }
  return { rows: matched.slice(input.offset, input.offset + input.limit), total: matched.length };
}

export async function exportTableCsv(prisma: PrismaClient, actor: TableActor, tableId: string): Promise<string> {
  const { columns } = await requireTable(prisma, actor, tableId, "read");
  return tableToCsv(columns, await allRows(prisma, tableId));
}

export async function getTableBotAccess(
  prisma: PrismaClient,
  actor: TableActor,
  tableId: string,
): Promise<DataTableBotAccessList> {
  if (actor.botId) throw new ClientError("FORBIDDEN", "Only a person can see who a table is shared with.");
  const { table } = await requireTable(prisma, actor, tableId, "read");
  const links = await prisma.dataTableBotLink.findMany({
    where: { tableId },
    orderBy: [{ createdAt: "asc" }, { botId: "asc" }],
    select: { botId: true },
  });
  return {
    linkedBotIds: links.map((link) => link.botId),
    defaultAccess: table.defaultBotAccess === "read" || table.defaultBotAccess === "write" ? table.defaultBotAccess : null,
    bots: table.botAccess.flatMap((entry) =>
      entry.permission === "read" || entry.permission === "write" || entry.permission === "none"
        ? [{ botId: entry.botId, permission: entry.permission }]
        : [],
    ),
  };
}

/**
 * A person sets the default or any bot's entry. A bot may only add or raise another bot's entry,
 * and only on a table it can write; the tool that calls this waits for the person's approval.
 */
export async function setTableBotAccess(
  prisma: PrismaClient,
  actor: TableActor,
  input: SetTableBotAccessInput,
  events?: Events,
): Promise<DataTableBotAccessList> {
  await prisma.$transaction(async (db) => {
    await lockTable(db, input.tableId);
    await requireTable(db, actor, input.tableId, "write");
    await changeTableBotAccess(db, actor, input);
    await dropLinksWithoutWriteAccess(db, input.tableId);
  });
  await events?.publishSpaceChange?.(actor.spaceId, "tables");
  return getTableBotAccess(prisma, { spaceId: actor.spaceId, userId: actor.userId }, input.tableId);
}

async function changeTableBotAccess(
  prisma: Prisma.TransactionClient,
  actor: TableActor,
  input: SetTableBotAccessInput,
) {
  if (input.defaultAccess !== undefined) {
    if (actor.botId) throw new ClientError("FORBIDDEN", "Only a person can change who a table is shared with.");
    await prisma.dataTable.update({ where: { id: input.tableId }, data: { defaultBotAccess: input.defaultAccess } });
  }
  if (input.botId && input.permission) {
    const bot = await prisma.bot.findFirst({ where: { id: input.botId, spaceId: actor.spaceId }, select: { id: true } });
    if (!bot) throw new ClientError("NOT_FOUND", "Bot not found");
    if (actor.botId && input.permission === "none")
      throw new ClientError("FORBIDDEN", "Only a person can remove a bot's access.");
    await prisma.dataTableBotAccess.upsert({
      where: { tableId_botId: { tableId: input.tableId, botId: input.botId } },
      create: { tableId: input.tableId, botId: input.botId, permission: input.permission },
      update: { permission: input.permission },
    });
  }
}

/** A link is only a default for writing, so it goes when the bot can no longer write. */
async function dropLinksWithoutWriteAccess(db: Prisma.TransactionClient, tableId: string) {
  const table = await db.dataTable.findUniqueOrThrow({
    where: { id: tableId },
    include: { botAccess: true, botLinks: true },
  });
  const lost = table.botLinks
    .filter((link) => botTablePermission(table.defaultBotAccess, table.botAccess, link.botId) !== "write")
    .map((link) => link.botId);
  if (lost.length) await db.dataTableBotLink.deleteMany({ where: { tableId, botId: { in: lost } } });
}
