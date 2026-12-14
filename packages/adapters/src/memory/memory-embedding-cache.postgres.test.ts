import { randomBytes } from "node:crypto";
import { asSystem, createDb, runAsTenant } from "@lares/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { databaseVectorCache } from "./memory-embedding-cache.js";

// The runtime login applies row-level security as a deployment does; the owner login seeds.
const runtimeUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const enabled =
  process.env.VERIFY_DATABASE && runtimeUrl && migrationUrl && runtimeUrl !== migrationUrl;

describe.skipIf(!enabled)("memory vector cache (PostgreSQL)", () => {
  const suffix = randomBytes(4).toString("hex");
  const organizationId = `vec-org-${suffix}`;
  const spaceA = `vec-a-${suffix}`;
  const spaceB = `vec-b-${suffix}`;
  const userId = `vec-user-${suffix}`;
  let owner: ReturnType<typeof createDb>;
  let app: ReturnType<typeof createDb>;

  beforeAll(async () => {
    owner = createDb(migrationUrl!);
    app = createDb(runtimeUrl!, { poolMax: 4 });
    const system = asSystem(owner.prisma);
    await system.organization.create({
      data: { id: organizationId, name: "Team", slug: organizationId, createdAt: new Date() },
    });
    for (const id of [spaceA, spaceB])
      await system.space.create({ data: { id, organizationId, name: id } });
  });

  afterAll(async () => {
    if (!owner) return;
    const system = asSystem(owner.prisma);
    await system.space.deleteMany({ where: { id: { in: [spaceA, spaceB] } } });
    await system.organization.deleteMany({ where: { id: organizationId } });
    for (const db of [owner, app]) {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });

  it("keeps vectors per Space and model, and saving twice is harmless", async () => {
    const vector = Float32Array.of(0.25, -0.5, 1);
    await runAsTenant({ spaceId: spaceA, userId }, async () => {
      const cache = databaseVectorCache(app.prisma, spaceA);
      await cache.write("m1", new Map([["h1", vector]]));
      await cache.write("m1", new Map([["h1", vector]]));
      expect(Array.from((await cache.read("m1", ["h1", "h2"])).get("h1")!)).toEqual(
        Array.from(vector),
      );
      expect((await cache.read("m2", ["h1"])).size).toBe(0);
    });
    await runAsTenant({ spaceId: spaceB, userId }, async () => {
      expect((await databaseVectorCache(app.prisma, spaceB).read("m1", ["h1"])).size).toBe(0);
    });
  });
});
