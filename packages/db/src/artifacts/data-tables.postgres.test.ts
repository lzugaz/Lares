import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { createDb } from "../database/client.js";
import { asSystem, runAsTenant } from "../database/row-security.js";
import * as raw from "./data-tables.js";


/** Every table function takes (prisma, actor, ...): run it as that actor's Space. */
type Fn<A extends unknown[], R> = (prisma: PrismaClient, actor: raw.TableActor, ...args: A) => Promise<R>;
const inSpace =
  <A extends unknown[], R>(fn: Fn<A, R>): Fn<A, R> =>
  (prisma, actor, ...args) =>
    runAsTenant({ spaceId: actor.spaceId, userId: actor.userId ?? "tables-user" }, () =>
      fn(prisma, actor, ...args),
    );
const addTableColumn = inSpace(raw.addTableColumn);
const createTable = inSpace(raw.createTable);
const deleteTable = inSpace(raw.deleteTable);
const deleteTableRows = inSpace(raw.deleteTableRows);
const exportTableCsv = inSpace(raw.exportTableCsv);
const getTable = inSpace(raw.getTable);
const getTableBotAccess = inSpace(raw.getTableBotAccess);
const importTableCsv = inSpace(raw.importTableCsv);
const insertTableRows = inSpace(raw.insertTableRows);
const listTables = inSpace(raw.listTables);
const queryTableRowsFor = inSpace(raw.queryTableRowsFor);
const removeTableColumn = inSpace(raw.removeTableColumn);
const setTableBotAccess = inSpace(raw.setTableBotAccess);
const updateTableColumn = inSpace(raw.updateTableColumn);
const updateTableRow = inSpace(raw.updateTableRow);

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("tables (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const organizationId = `tables-org-${suffix}`;
  const spaceId = `tables-space-${suffix}`;
  const otherSpaceId = `tables-other-space-${suffix}`;
  const userId = `tables-user-${suffix}`;
  let prisma: PrismaClient;
  let fixtures: PrismaClient;
  let close: () => Promise<void>;
  let botA: string;
  let botB: string;
  let strangerBot: string;
  const person = { spaceId, userId };
  const asPerson = <T>(run: () => Promise<T>) => runAsTenant({ spaceId, userId }, run);
  const asBot = <T>(_botId: string, run: () => Promise<T>) => runAsTenant({ spaceId, userId }, run);

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    fixtures = asSystem(prisma);
    close = async () => {
      await prisma.$disconnect();
      await db.pool.end();
    };
    await fixtures.user.create({
      data: { id: userId, name: "Tables tester", email: `${userId}@example.test` },
    });
    await fixtures.organization.create({
      data: { id: organizationId, name: "Tables Org", slug: organizationId, createdAt: new Date() },
    });
    for (const id of [spaceId, otherSpaceId])
      await fixtures.space.create({
        data: { id, organizationId, name: "General", isDefault: id === spaceId },
      });
    const bot = (space: string, name: string) =>
      fixtures.bot.create({ data: { spaceId: space, userId, name, color: "blue" } });
    botA = (await bot(spaceId, "Ada")).id;
    botB = (await bot(spaceId, "Bo")).id;
    strangerBot = (await bot(otherSpaceId, "Stranger")).id;
  });
  afterAll(async () => {
    if (!prisma) return;
    await fixtures.organization.deleteMany({ where: { id: organizationId } });
    await fixtures.user.delete({ where: { id: userId } });
    await close();
  });

  const clients = async () =>
    asPerson(() =>
      createTable(prisma, person, {
        name: "Clients",
        columns: [
          { name: "Name", type: "text" },
          { name: "Owes", type: "number" },
          { name: "Status", type: "select", options: ["Paid", "Unpaid"] },
        ],
      }),
    );

  it("starts a person's table open to every bot, and a bot's table closed to the others", async () => {
    const mine = await clients();
    const byBot = await asBot(botA, () =>
      createTable(prisma, { spaceId, botId: botA }, { name: "Leads", columns: [] }),
    );
    expect(byBot.createdByBotId).toBe(botA);
    const seenByA = (await asBot(botA, () => listTables(prisma, { spaceId, botId: botA }))).map((t) => t.id);
    const seenByB = (await asBot(botB, () => listTables(prisma, { spaceId, botId: botB }))).map((t) => t.id);
    expect(seenByA).toEqual(expect.arrayContaining([mine.id, byBot.id]));
    expect(seenByB).toContain(mine.id);
    expect(seenByB).not.toContain(byBot.id);
    await expect(
      asBot(botB, () => getTable(prisma, { spaceId, botId: botB }, byBot.id)),
    ).rejects.toMatchObject({ kind: "NOT_FOUND" });
    await expect(
      asBot(botB, () =>
        insertTableRows(prisma, { spaceId, botId: botB }, { tableId: byBot.id, rows: [{}] }),
      ),
    ).rejects.toMatchObject({ kind: "NOT_FOUND" });
  });

  it("never shows another space's tables, to people or bots", async () => {
    const mine = await clients();
    const other = { spaceId: otherSpaceId, userId };
    await expect(
      runAsTenant(other, () => getTable(prisma, other, mine.id)),
    ).rejects.toMatchObject({ kind: "NOT_FOUND" });
    await expect(
      runAsTenant(other, () => queryTableRowsFor(prisma, { ...other, botId: strangerBot }, { tableId: mine.id })),
    ).rejects.toMatchObject({ kind: "NOT_FOUND" });
    expect((await runAsTenant(other, () => listTables(prisma, other))).map((t) => t.id)).not.toContain(mine.id);
  });

  it("lets a bot read but not write a table shared read only, and only a person can unshare", async () => {
    const table = await clients();
    const person2 = { ...person };
    await asPerson(() =>
      setTableBotAccess(prisma, person2, { tableId: table.id, botId: botB, permission: "read" }),
    );
    const bot = { spaceId, botId: botB };
    await asPerson(() => insertTableRows(prisma, person, { tableId: table.id, rows: [{ Name: "Acme" }] }));
    expect((await queryTableRowsFor(prisma, bot, { tableId: table.id })).total).toBe(1);
    await expect(
      insertTableRows(prisma, bot, { tableId: table.id, rows: [{ Name: "x" }] }),
    ).rejects.toMatchObject({ kind: "FORBIDDEN" });
    await asPerson(() =>
      setTableBotAccess(prisma, person, { tableId: table.id, botId: botA, permission: "none" }),
    );
    await expect(getTable(prisma, { spaceId, botId: botA }, table.id)).rejects.toMatchObject({
      kind: "NOT_FOUND",
    });
    const access = await getTableBotAccess(prisma, person, table.id);
    expect(access.defaultAccess).toBe("write");
    await expect(getTableBotAccess(prisma, bot, table.id)).rejects.toMatchObject({ kind: "FORBIDDEN" });
  });

  it("lets a bot with write share with another bot in its space, but not change the default or revoke", async () => {
    const byBot = { spaceId, botId: botA };
    const table = await createTable(prisma, byBot, { name: "Private", columns: [] });
    await setTableBotAccess(prisma, byBot, { tableId: table.id, botId: botB, permission: "read" });
    expect((await getTable(prisma, { spaceId, botId: botB }, table.id)).permission).toBe("read");
    await expect(
      setTableBotAccess(prisma, byBot, { tableId: table.id, defaultAccess: "write" }),
    ).rejects.toMatchObject({ kind: "FORBIDDEN" });
    await expect(
      setTableBotAccess(prisma, byBot, { tableId: table.id, botId: botB, permission: "none" }),
    ).rejects.toMatchObject({ kind: "FORBIDDEN" });
    await expect(
      setTableBotAccess(prisma, byBot, { tableId: table.id, botId: strangerBot, permission: "read" }),
    ).rejects.toMatchObject({ kind: "NOT_FOUND" });
    // A bot that only reads cannot share.
    await expect(
      setTableBotAccess(prisma, { spaceId, botId: botB }, { tableId: table.id, botId: botB, permission: "write" }),
    ).rejects.toMatchObject({ kind: "FORBIDDEN" });
  });

  it("validates rows, filters and sorts them, and keeps cells encrypted at rest", async () => {
    const table = await clients();
    const [nameId, owesId, statusId] = table.columns.map((c) => c.id) as [string, string, string];
    await asPerson(() =>
      insertTableRows(prisma, person, {
        tableId: table.id,
        rows: [
          { [nameId]: "Zed Corp", [owesId]: 40, [statusId]: "Unpaid" },
          { Name: "Acme", Owes: "250", Status: "unpaid" },
          { Name: "Birch", Status: "Paid" },
        ],
      }),
    );
    await expect(
      asPerson(() => insertTableRows(prisma, person, { tableId: table.id, rows: [{ Owes: "lots" }] })),
    ).rejects.toMatchObject({ kind: "BAD_REQUEST" });
    const unpaid = await asPerson(() =>
      queryTableRowsFor(prisma, person, {
        tableId: table.id,
        filters: [{ columnId: statusId, op: "eq", value: "Unpaid" }],
        sort: [{ columnId: owesId, direction: "desc" }],
      }),
    );
    expect(unpaid.rows.map((row) => row.values[nameId])).toEqual(["Acme", "Zed Corp"]);
    // Read as the system: row-level security hides rows from a bare query.
    const [raw] = await fixtures.$queryRaw<Array<{ values: unknown }>>`
      SELECT "values" FROM data_table_rows WHERE "tableId" = ${table.id} LIMIT 1`;
    expect(raw).toBeDefined();
    expect(JSON.stringify(raw?.values)).not.toMatch(/Zed|Acme|Birch/);
    expect(JSON.stringify(raw?.values)).toContain("$sealed");
  });

  it("enforces the column, row and row-size limits", async () => {
    const table = await clients();
    await expect(
      asPerson(() =>
        createTable(prisma, person, {
          name: "Wide",
          columns: Array.from({ length: 51 }, (_, i) => ({ name: `c${i}`, type: "text" as const })),
        }),
      ),
    ).rejects.toMatchObject({ kind: "BAD_REQUEST" });
    await expect(
      asPerson(() => addTableColumn(prisma, person, { tableId: table.id, name: "Name", type: "text" })),
    ).rejects.toMatchObject({ kind: "BAD_REQUEST" });
    const big = await asPerson(() =>
      createTable(prisma, person, { name: "Big", columns: [{ name: "Note", type: "long_text" }] }),
    );
    await expect(
      asPerson(() =>
        insertTableRows(prisma, person, { tableId: big.id, rows: [{ Note: "x".repeat(100 * 1024) }] }),
      ),
    ).rejects.toMatchObject({ kind: "BAD_REQUEST" });
    await fixtures.dataTableRow.createMany({
      data: Array.from({ length: 10_000 }, (_, i) => ({
        id: `limit-${suffix}-${i}`,
        tableId: big.id,
        spaceId,
        values: {},
      })),
    });
    await expect(
      asPerson(() => insertTableRows(prisma, person, { tableId: big.id, rows: [{}] })),
    ).rejects.toMatchObject({ kind: "BAD_REQUEST" });
  });

  it("converts a column's type and counts the cells it had to empty", async () => {
    const table = await clients();
    const [nameId, owesId] = table.columns.map((c) => c.id) as [string, string];
    await asPerson(() =>
      insertTableRows(prisma, person, {
        tableId: table.id,
        rows: [{ Name: "a", Owes: 5 }, { Name: "b", Owes: 7 }, { Name: "c" }],
      }),
    );
    const toText = await asPerson(() =>
      updateTableColumn(prisma, person, { tableId: table.id, columnId: owesId, type: "text" }),
    );
    expect(toText.lost).toBe(0);
    const back = await asPerson(() =>
      updateTableColumn(prisma, person, { tableId: table.id, columnId: nameId, type: "number" }),
    );
    expect(back.lost).toBe(3);
    const toSelect = await asPerson(() =>
      updateTableColumn(prisma, person, { tableId: table.id, columnId: owesId, type: "select" }),
    );
    expect(toSelect.table.columns.find((c) => c.id === owesId)?.options).toEqual(["5", "7"]);
    const rows = await asPerson(() => queryTableRowsFor(prisma, person, { tableId: table.id }));
    expect(rows.rows.map((r) => r.values[owesId])).toEqual(expect.arrayContaining(["5", "7"]));
  });

  it("removes a column's data with the column, edits and deletes rows", async () => {
    const table = await clients();
    const [nameId, owesId] = table.columns.map((c) => c.id) as [string, string];
    const [row] = await asPerson(() =>
      insertTableRows(prisma, person, { tableId: table.id, rows: [{ Name: "a", Owes: 5 }] }),
    );
    await asPerson(() => updateTableRow(prisma, person, { tableId: table.id, rowId: row!.id, values: { [owesId]: null, Name: "A" } }));
    const edited = await asPerson(() => queryTableRowsFor(prisma, person, { tableId: table.id }));
    expect(edited.rows[0]?.values).toEqual({ [nameId]: "A" });
    await asPerson(() => removeTableColumn(prisma, person, { tableId: table.id, columnId: nameId }));
    expect((await asPerson(() => queryTableRowsFor(prisma, person, { tableId: table.id }))).rows[0]?.values).toEqual({});
    expect(await asPerson(() => deleteTableRows(prisma, person, { tableId: table.id, rowIds: [row!.id] }))).toBe(1);
  });

  it("imports and exports CSV, and links rows between tables", async () => {
    const imported = await asPerson(() =>
      importTableCsv(prisma, person, { name: "Imported", csv: "Name,Seats\nAcme,5\n\"Big, Inc\",9\n" }),
    );
    expect(imported.rowCount).toBe(2);
    expect(imported.columns.map((c) => c.type)).toEqual(["text", "number"]);
    expect(await asPerson(() => exportTableCsv(prisma, person, imported.id))).toBe(
      'Name,Seats\r\nAcme,5\r\n"Big, Inc",9\r\n',
    );
    const orders = await asPerson(() =>
      createTable(prisma, person, {
        name: "Orders",
        columns: [{ name: "Client", type: "link", linkTableId: imported.id }],
      }),
    );
    const target = (await asPerson(() => queryTableRowsFor(prisma, person, { tableId: imported.id }))).rows[0]!;
    await asPerson(() => insertTableRows(prisma, person, { tableId: orders.id, rows: [{ Client: target.id }] }));
    await expect(
      asPerson(() => insertTableRows(prisma, person, { tableId: orders.id, rows: [{ Client: "nope" }] })),
    ).rejects.toMatchObject({ kind: "BAD_REQUEST" });
  });

  it("lets only a person delete a table", async () => {
    const table = await clients();
    await expect(deleteTable(prisma, { spaceId, botId: botA }, table.id)).rejects.toMatchObject({
      kind: "FORBIDDEN",
    });
    await asPerson(() => deleteTable(prisma, person, table.id));
    await expect(asPerson(() => getTable(prisma, person, table.id))).rejects.toMatchObject({ kind: "NOT_FOUND" });
  });
});
