import type { DataTableColumn } from "@lares/contracts";
import { DataTableBotPermissionSchema, DataTableColumnTypeSchema, Id } from "@lares/contracts";
import { ClientError } from "@lares/core";
import {
  addTableColumn,
  createTable,
  deleteTableRows,
  getTable,
  insertTableRows,
  listTables,
  queryTableRowsFor,
  removeTableColumn,
  setTableBotAccess,
  setTableLink,
  updateTableColumn,
  updateTableRow,
} from "@lares/db";
import * as z from "zod";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolHandlers } from "./run-tool-gate.js";

/** The bot itself is the actor, so the backend only lets it see what is shared with it. */
function actorOf(ctx: RunContext) {
  return { spaceId: ctx.run.spaceId, userId: ctx.run.userId, botId: ctx.bot.id };
}

const ColumnArg = z.object({
  name: z.string(),
  type: DataTableColumnTypeSchema,
  options: z.array(z.string()).optional(),
  link_table_id: Id.optional(),
});
const Values = z.record(z.string(), z.unknown());

const ARGS = {
  tables: z.object({ table_id: Id.optional() }),
  table_query: z.object({
    table_id: Id,
    filters: z
      .array(z.object({ column: z.string(), op: z.string(), value: z.unknown().optional() }))
      .optional(),
    sort: z
      .array(z.object({ column: z.string(), direction: z.enum(["asc", "desc"]).optional() }))
      .optional(),
    search: z.string().optional(),
    limit: z.number().int().optional(),
    offset: z.number().int().optional(),
  }),
  table_insert: z.object({ table_id: Id, rows: z.array(Values) }),
  table_update: z.object({ table_id: Id, row_id: Id, values: Values }),
  table_delete_rows: z.object({ table_id: Id, row_ids: z.array(Id) }),
  table_create: z.object({
    name: z.string(),
    description: z.string().optional(),
    columns: z.array(ColumnArg),
  }),
  table_link: z.object({ table_id: Id, linked: z.boolean().optional() }),
  table_add_column: ColumnArg.extend({ table_id: Id }),
  table_change_column: z.object({
    table_id: Id,
    column: z.string(),
    new_name: z.string().optional(),
    new_type: DataTableColumnTypeSchema.optional(),
    options: z.array(z.string()).optional(),
    remove: z.boolean().optional(),
  }),
  table_share: z.object({
    table_id: Id,
    bot_id: Id,
    permission: DataTableBotPermissionSchema,
  }),
};

function columnFor(columns: readonly DataTableColumn[], key: string): DataTableColumn {
  const wanted = key.trim().toLowerCase();
  const found =
    columns.find((column) => column.id === key) ??
    columns.find((column) => column.name.toLowerCase() === wanted);
  if (!found) throw new ClientError("BAD_REQUEST", `This table has no column "${key}".`);
  return found;
}

const asColumn = (spec: z.infer<typeof ColumnArg>) => ({
  name: spec.name,
  type: spec.type,
  options: spec.options,
  linkTableId: spec.link_table_id,
});

type Handlers = {
  [K in keyof typeof ARGS]: (ctx: RunContext, args: z.infer<(typeof ARGS)[K]>) => Promise<unknown>;
};

const HANDLERS: Handlers = {
  async tables(ctx, { table_id }) {
    const actor = actorOf(ctx);
    if (table_id) return { table: await getTable(ctx.deps.prisma, actor, table_id) };
    return { tables: await listTables(ctx.deps.prisma, actor) };
  },
  async table_query(ctx, args) {
    const actor = actorOf(ctx);
    const { columns } = await getTable(ctx.deps.prisma, actor, args.table_id);
    const id = (key: string) => columnFor(columns, key).id;
    const result = await queryTableRowsFor(ctx.deps.prisma, actor, {
      tableId: args.table_id,
      filters: (args.filters ?? []).map((filter) => ({
        columnId: id(filter.column),
        op: filter.op as "eq",
        value: filter.value,
      })),
      sort: (args.sort ?? []).map((sort) => ({
        columnId: id(sort.column),
        direction: sort.direction ?? "asc",
      })),
      search: args.search,
      limit: args.limit,
      offset: args.offset,
    });
    return {
      total: result.total,
      rows: result.rows.map((row) => ({ id: row.id, values: row.values })),
    };
  },
  async table_insert(ctx, args) {
    const rows = await insertTableRows(
      ctx.deps.prisma,
      actorOf(ctx),
      { tableId: args.table_id, rows: args.rows },
      ctx.deps.events,
    );
    return { inserted: rows.map((row) => row.id) };
  },
  async table_update(ctx, args) {
    const row = await updateTableRow(
      ctx.deps.prisma,
      actorOf(ctx),
      { tableId: args.table_id, rowId: args.row_id, values: args.values },
      ctx.deps.events,
    );
    return { row: { id: row.id, values: row.values } };
  },
  async table_delete_rows(ctx, args) {
    const removed = await deleteTableRows(
      ctx.deps.prisma,
      actorOf(ctx),
      { tableId: args.table_id, rowIds: args.row_ids },
      ctx.deps.events,
    );
    return { removed };
  },
  async table_create(ctx, args) {
    const actor = actorOf(ctx);
    // Only tables this bot can see count, so the refusal never reveals a hidden one.
    const wanted = args.name.trim().toLowerCase();
    const same = (await listTables(ctx.deps.prisma, actor)).find(
      (table) => table.name.toLowerCase() === wanted,
    );
    if (same)
      throw new ClientError(
        "BAD_REQUEST",
        `A table named "${same.name}" already exists (id ${same.id}). Add to it, or choose another name.`,
      );
    const table = await createTable(
      ctx.deps.prisma,
      actor,
      { name: args.name, description: args.description, columns: args.columns.map(asColumn) },
      ctx.deps.events,
    );
    return { table };
  },
  async table_link(ctx, args) {
    const linked = args.linked ?? true;
    await setTableLink(
      ctx.deps.prisma,
      actorOf(ctx),
      { tableId: args.table_id, botId: ctx.bot.id, linked },
      ctx.deps.events,
    );
    return { linked };
  },
  async table_add_column(ctx, { table_id, ...spec }) {
    const { table } = await addTableColumn(
      ctx.deps.prisma,
      actorOf(ctx),
      { tableId: table_id, ...asColumn(spec) },
      ctx.deps.events,
    );
    return { table };
  },
  async table_change_column(ctx, args) {
    const actor = actorOf(ctx);
    const { columns } = await getTable(ctx.deps.prisma, actor, args.table_id);
    const column = columnFor(columns, args.column);
    const result = args.remove
      ? await removeTableColumn(
          ctx.deps.prisma,
          actor,
          { tableId: args.table_id, columnId: column.id },
          ctx.deps.events,
        )
      : await updateTableColumn(
          ctx.deps.prisma,
          actor,
          {
            tableId: args.table_id,
            columnId: column.id,
            name: args.new_name,
            type: args.new_type,
            options: args.options,
          },
          ctx.deps.events,
        );
    return { table: result.table, emptiedCells: result.lost };
  },
  async table_share(ctx, args) {
    await setTableBotAccess(
      ctx.deps.prisma,
      actorOf(ctx),
      { tableId: args.table_id, botId: args.bot_id, permission: args.permission },
      ctx.deps.events,
    );
    return { shared: true };
  },
};

export const tableTools: ToolHandlers = Object.fromEntries(
  (Object.keys(ARGS) as Array<keyof typeof ARGS>).map((name) => [
    name,
    async (ctx, call) => {
      const parsed = ARGS[name].safeParse(call.args);
      if (!parsed.success) return call.finish({ error: `Invalid arguments for ${name}.` });
      try {
        // Each handler takes the arguments its own schema parsed.
        const handler = HANDLERS[name] as (ctx: RunContext, args: unknown) => Promise<unknown>;
        return call.finish(await handler(ctx, parsed.data));
      } catch (error) {
        if (error instanceof ClientError) return call.finish({ error: error.message });
        throw error;
      }
    },
  ]),
);
