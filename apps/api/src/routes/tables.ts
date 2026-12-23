import { ClientError } from "@lares/core";
import {
  addTableColumn,
  createTable,
  deleteTable,
  deleteTableRows,
  exportTableCsv,
  getTable,
  getTableBotAccess,
  importTableCsv,
  insertTableRows,
  listBotTables,
  listTables,
  queryTableRowsFor,
  removeTableColumn,
  setTableBotAccess,
  setTableLink,
  updateTable,
  updateTableColumn,
  updateTableRow,
} from "@lares/db";
import type { RouterContext } from "./context.js";

/** People reach every table in their Space; bots reach theirs through the run tools. */
export function tablesRoutes(ctx: RouterContext) {
  const { deps, tablesEnabled } = ctx;

  async function personIn(actor: { spaceId: string; userId: string }) {
    const member = await deps.prisma.spaceMember.findUnique({
      where: { spaceId_userId: { spaceId: actor.spaceId, userId: actor.userId } },
      select: { userId: true },
    });
    if (!member) throw new ClientError("FORBIDDEN", "Not a member of this Space");
    return { spaceId: actor.spaceId, userId: actor.userId };
  }

  const { tables } = tablesEnabled;
  return {
    tables: {
      list: tables.list.handler(async ({ context }) =>
        listTables(deps.prisma, await personIn(context.actor)),
      ),
      get: tables.get.handler(async ({ context, input }) =>
        getTable(deps.prisma, await personIn(context.actor), input.tableId),
      ),
      create: tables.create.handler(async ({ context, input }) =>
        createTable(deps.prisma, await personIn(context.actor), input, deps.events),
      ),
      importCsv: tables.importCsv.handler(async ({ context, input }) =>
        importTableCsv(deps.prisma, await personIn(context.actor), input, deps.events),
      ),
      exportCsv: tables.exportCsv.handler(async ({ context, input }) => ({
        csv: await exportTableCsv(deps.prisma, await personIn(context.actor), input.tableId),
      })),
      update: tables.update.handler(async ({ context, input }) =>
        updateTable(deps.prisma, await personIn(context.actor), input, deps.events),
      ),
      remove: tables.remove.handler(async ({ context, input }) => {
        await deleteTable(deps.prisma, await personIn(context.actor), input.tableId, deps.events);
        return { ok: true as const };
      }),
      addColumn: tables.addColumn.handler(async ({ context, input }) =>
        addTableColumn(deps.prisma, await personIn(context.actor), input, deps.events),
      ),
      updateColumn: tables.updateColumn.handler(async ({ context, input }) =>
        updateTableColumn(deps.prisma, await personIn(context.actor), input, deps.events),
      ),
      removeColumn: tables.removeColumn.handler(async ({ context, input }) =>
        removeTableColumn(deps.prisma, await personIn(context.actor), input, deps.events),
      ),
      rows: {
        query: tables.rows.query.handler(async ({ context, input }) =>
          queryTableRowsFor(deps.prisma, await personIn(context.actor), input),
        ),
        insert: tables.rows.insert.handler(async ({ context, input }) =>
          insertTableRows(deps.prisma, await personIn(context.actor), input, deps.events),
        ),
        update: tables.rows.update.handler(async ({ context, input }) =>
          updateTableRow(deps.prisma, await personIn(context.actor), input, deps.events),
        ),
        remove: tables.rows.remove.handler(async ({ context, input }) => ({
          removed: await deleteTableRows(
            deps.prisma,
            await personIn(context.actor),
            input,
            deps.events,
          ),
        })),
      },
      botAccess: tables.botAccess.handler(async ({ context, input }) =>
        getTableBotAccess(deps.prisma, await personIn(context.actor), input.tableId),
      ),
      setBotAccess: tables.setBotAccess.handler(async ({ context, input }) =>
        setTableBotAccess(deps.prisma, await personIn(context.actor), input, deps.events),
      ),
      forBot: tables.forBot.handler(async ({ context, input }) =>
        listBotTables(deps.prisma, await personIn(context.actor), input.botId),
      ),
      setLink: tables.setLink.handler(async ({ context, input }) => {
        await setTableLink(deps.prisma, await personIn(context.actor), input, deps.events);
        return { ok: true as const };
      }),
    },
  };
}
