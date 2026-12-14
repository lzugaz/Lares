import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { createDb } from "../database/client.js";
import { asSystem } from "../database/row-security.js";
import { privacyModeOn } from "./privacy-mode.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("privacy mode (PostgreSQL)", () => {
  const id = `privacy-${process.pid}-${Date.now()}`;
  let prisma: PrismaClient;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    prisma = asSystem(db.prisma);
    close = async () => {
      await prisma.user.deleteMany({ where: { id } });
      await db.prisma.$disconnect();
      await db.pool.end();
    };
  });

  afterAll(async () => close?.());

  it("is off for a new account, on once saved, and off for an unknown one", async () => {
    await prisma.user.create({ data: { id, name: "Test", email: `${id}@example.com` } });
    expect(await privacyModeOn(prisma, id)).toBe(false);
    await prisma.user.update({ where: { id }, data: { privacyMode: true } });
    expect(await privacyModeOn(prisma, id)).toBe(true);
    expect(await privacyModeOn(prisma, `${id}-missing`)).toBe(false);
    expect(await privacyModeOn(prisma, undefined)).toBe(false);
  });
});
