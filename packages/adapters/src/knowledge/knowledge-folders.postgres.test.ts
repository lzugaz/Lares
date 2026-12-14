import { randomBytes } from "node:crypto";
import { asSystem, createDb, runAsTenant } from "@lares/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { userKnowledgeRoots } from "./knowledge-search.js";

// The runtime login applies row-level security as a deployment does; the owner login seeds.
const runtimeUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const enabled =
  process.env.VERIFY_DATABASE && runtimeUrl && migrationUrl && runtimeUrl !== migrationUrl;

describe.skipIf(!enabled)("a person's document folders (PostgreSQL)", () => {
  const suffix = randomBytes(4).toString("hex");
  const organizationId = `kf-org-${suffix}`;
  const spaceId = `kf-space-${suffix}`;
  const alice = `kf-alice-${suffix}`;
  const bob = `kf-bob-${suffix}`;
  let owner: ReturnType<typeof createDb>;
  let app: ReturnType<typeof createDb>;

  // The suite config restores the environment before every test.
  beforeEach(() => {
    vi.stubEnv("LARES_KNOWLEDGE_FOLDERS", "on");
  });

  beforeAll(async () => {
    owner = createDb(migrationUrl!);
    app = createDb(runtimeUrl!, { poolMax: 4 });
    const system = asSystem(owner.prisma);
    const createdAt = new Date();
    await system.organization.create({
      data: { id: organizationId, name: "Team", slug: organizationId, createdAt },
    });
    await system.space.create({ data: { id: spaceId, organizationId, name: "Team" } });
    for (const userId of [alice, bob]) {
      await system.user.create({
        data: { id: userId, name: userId, email: `${userId}@lares.test`, emailVerified: true },
      });
      await system.member.create({
        data: { id: `${userId}-org`, organizationId, userId, role: "member", createdAt },
      });
      await system.spaceMember.create({
        data: { id: `${userId}-member`, spaceId, organizationId, userId, createdAt },
      });
    }
    await runAsTenant({ spaceId, userId: alice }, () =>
      app.prisma.userKnowledgeFolder.create({ data: { userId: alice, path: "/docs/alice" } }),
    );
  });

  afterAll(async () => {
    if (!owner) return;
    const system = asSystem(owner.prisma);
    await system.space.deleteMany({ where: { id: spaceId } });
    await system.user.deleteMany({ where: { id: { in: [alice, bob] } } });
    await system.organization.deleteMany({ where: { id: organizationId } });
    for (const db of [owner, app]) {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });

  it("offers a person's folders in their own chat and nobody else's", async () => {
    const own = { privateMemberUserId: alice, ownerStartedRun: true };
    expect(await userKnowledgeRoots(app.prisma, { spaceId, userId: alice }, own)).toEqual([
      "/docs/alice",
    ]);
    expect(
      await userKnowledgeRoots(
        app.prisma,
        { spaceId, userId: bob },
        {
          privateMemberUserId: bob,
          ownerStartedRun: true,
        },
      ),
    ).toEqual([]);
  });

  it("offers none in a chat the Space's other members read", async () => {
    expect(
      await userKnowledgeRoots(
        app.prisma,
        { spaceId, userId: alice },
        {
          privateMemberUserId: null,
          ownerStartedRun: true,
        },
      ),
    ).toEqual([]);
  });
});
