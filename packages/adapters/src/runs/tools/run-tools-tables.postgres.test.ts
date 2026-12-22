import { randomUUID } from "node:crypto";
import { createDb, runAsSystem, runAsTenant } from "@lares/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import { tableTools } from "./run-tools-tables.js";

const postgres =
  process.env.VERIFY_DATABASE === "1" && process.env.DATABASE_URL ? describe : describe.skip;

postgres("table tools (PostgreSQL)", () => {
  const { prisma, pool } = createDb(process.env.DATABASE_URL ?? "");
  const id = `table-tools-${randomUUID()}`;
  const spaceId = `${id}-space`;
  const userId = `${id}-user`;
  const organizationId = `${id}-org`;
  const fixture = <T>(fn: () => Promise<T>) => runAsSystem("test fixture", fn);
  let ada: string;
  let bo: string;

  const call = async (botId: string, tool: string, args: unknown) => {
    const ctx = { run: { spaceId, userId }, bot: { id: botId }, deps: { prisma } } as RunContext;
    const handler = tableTools[tool];
    const inTenant = <T>(fn: () => Promise<T>) => runAsTenant({ spaceId, userId }, fn);
    if (!handler) throw new Error(`no ${tool}`);
    return (await inTenant(() =>
      handler(ctx, { args, finish: (value: unknown) => value } as never),
    )) as { [key: string]: ReturnType<typeof JSON.parse> };
  };

  beforeAll(async () => {
    await fixture(async () => {
      await prisma.user.create({ data: { id: userId, name: "Owner", email: `${id}@lares.test` } });
      await prisma.organization.create({
        data: { id: organizationId, name: "Tables", slug: id, createdAt: new Date() },
      });
      await prisma.space.create({ data: { id: spaceId, organizationId, name: "Tables" } });
      ada = (await prisma.bot.create({ data: { spaceId, userId, name: "Ada", color: "ink" } })).id;
      bo = (await prisma.bot.create({ data: { spaceId, userId, name: "Bo", color: "ink" } })).id;
    });
  });
  afterAll(async () => {
    await fixture(async () => {
      await prisma.organization.deleteMany({ where: { id: organizationId } });
      await prisma.user.delete({ where: { id: userId } });
    });
    await prisma.$disconnect();
    await pool.end();
  });

  it("builds a table, logs rows by column name, and answers a question with a filter", async () => {
    const created = await call(ada, "table_create", {
      name: "Invoices",
      columns: [
        { name: "Client", type: "text" },
        { name: "Amount", type: "number" },
        { name: "Paid", type: "checkbox" },
      ],
    });
    const tableId = created.table.id as string;
    await call(ada, "table_insert", {
      table_id: tableId,
      rows: [
        { Client: "Acme", Amount: 120, Paid: true },
        { Client: "Birch", Amount: 80, Paid: false },
        { Client: "Cedar", Amount: 300 },
      ],
    });
    const unpaid = await call(ada, "table_query", {
      table_id: tableId,
      filters: [{ column: "paid", op: "neq", value: true }],
      sort: [{ column: "Amount", direction: "desc" }],
    });
    expect(unpaid.total).toBe(2);
    expect(unpaid.rows).toHaveLength(2);
    const bad = await call(ada, "table_insert", { table_id: tableId, rows: [{ Amount: "lots" }] });
    expect(bad.error).toMatch(/Amount must be a number/);
    const listed = await call(ada, "tables", {});
    expect(listed.tables.map((t: { id: string }) => t.id)).toContain(tableId);
  });

  it("keeps a table from a bot it was not shared with, until a bot shares it", async () => {
    const { table } = await call(ada, "table_create", {
      name: "Leads",
      columns: [{ name: "Name", type: "text" }],
    });
    expect((await call(bo, "tables", {})).tables.map((t: { id: string }) => t.id)).not.toContain(
      table.id,
    );
    expect((await call(bo, "table_query", { table_id: table.id })).error).toBe("Table not found");
    expect(
      (await call(bo, "table_insert", { table_id: table.id, rows: [{ Name: "x" }] })).error,
    ).toBe("Table not found");
    await call(ada, "table_share", { table_id: table.id, bot_id: bo, permission: "read" });
    expect((await call(bo, "table_query", { table_id: table.id })).total).toBe(0);
    expect(
      (await call(bo, "table_insert", { table_id: table.id, rows: [{ Name: "x" }] })).error,
    ).toMatch(/read only/);
  });

  it("changes a column by name and reports the cells it emptied", async () => {
    const { table } = await call(ada, "table_create", {
      name: "Notes",
      columns: [{ name: "Note", type: "text" }],
    });
    await call(ada, "table_insert", {
      table_id: table.id,
      rows: [{ Note: "5" }, { Note: "five" }],
    });
    const changed = await call(ada, "table_change_column", {
      table_id: table.id,
      column: "note",
      new_type: "number",
    });
    expect(changed.emptiedCells).toBe(1);
    const removed = await call(ada, "table_change_column", {
      table_id: table.id,
      column: "Note",
      remove: true,
    });
    expect(removed.table.columns).toEqual([]);
  });
});
