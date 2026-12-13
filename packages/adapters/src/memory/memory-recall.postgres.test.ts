import { randomBytes } from "node:crypto";
import type { AdapterContext } from "@lares/adapter-kit";
import { asSystem, createDb, runAsTenant } from "@lares/db";
import { MarkdownMemoryStore } from "@lares/memory";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RunContext } from "../runs/assembly/run-context.js";
import { memoryTools } from "../runs/tools/run-tools-memory.js";

// The runtime login applies row-level security as a deployment does; the owner login seeds.
const runtimeUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const enabled =
  process.env.VERIFY_DATABASE && runtimeUrl && migrationUrl && runtimeUrl !== migrationUrl;

describe.skipIf(!enabled)("recall_memory over built-in memory (PostgreSQL)", () => {
  const suffix = randomBytes(4).toString("hex");
  const organizationId = `recall-org-${suffix}`;
  const spaceId = `recall-space-${suffix}`;
  const botId = `recall-bot-${suffix}`;
  const alice = `recall-alice-${suffix}`;
  const bob = `recall-bob-${suffix}`;
  let owner: ReturnType<typeof createDb>;
  let app: ReturnType<typeof createDb>;
  let store: MarkdownMemoryStore;

  const contextFor = (userId: string): AdapterContext => ({
    operationId: "recall",
    traceId: "recall",
    spaceId,
    userId,
    botId,
    signal: new AbortController().signal,
  });
  /** A private chat between the bot and `userId`, as the run reads memory in it. */
  const recall = (userId: string, query: string) =>
    runAsTenant({ spaceId, userId }, async () => {
      let result: unknown;
      const ctx = {
        secrets: [],
        bot: { id: botId },
        context: contextFor(userId),
        privateMemberUserId: userId,
        memory: { semantic: null, scope: null, indexed: true },
        deps: { memory: store, now: () => new Date("2026-12-01T12:00:00Z") },
      } as unknown as RunContext;
      await memoryTools.recall_memory!(ctx, {
        args: { query },
        finish: (value: unknown) => {
          result = value;
          return value;
        },
      } as never);
      return JSON.stringify(result);
    });
  const save = (
    userId: string,
    scope: "member" | "user",
    content: string,
    expectedRevision: number,
  ) =>
    runAsTenant({ spaceId, userId }, () =>
      store.commit(
        {
          scope,
          ...(scope === "member" ? { botId, memberUserId: userId } : {}),
          path: "MEMORY.md",
          content,
          expectedRevision,
        },
        contextFor(userId),
      ),
    );

  beforeAll(async () => {
    owner = createDb(migrationUrl!);
    app = createDb(runtimeUrl!, { poolMax: 4 });
    store = new MarkdownMemoryStore(app.prisma);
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
    await system.bot.create({
      data: { id: botId, spaceId, userId: alice, name: "Helper", color: "ink" },
    });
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

  it("finds what each save leaves, as soon as it commits", async () => {
    await save(alice, "member", "Dana's flight lands Tuesday at 9\n", 0);
    expect(await recall(alice, "When does Dana's flight land?")).toContain("lands Tuesday");
    await save(alice, "member", "Dana's flight lands Wednesday at 7\n", 1);
    const replaced = await recall(alice, "Dana flight");
    expect(replaced).toContain("lands Wednesday");
    expect(replaced).not.toContain("lands Tuesday");
    await runAsTenant({ spaceId, userId: alice }, () =>
      store.remove(
        { scope: "member", botId, memberUserId: alice, path: "MEMORY.md" },
        contextFor(alice),
      ),
    );
    expect(await recall(alice, "Dana flight")).not.toContain("Dana");
  });

  it("never finds one member's private memory for another", async () => {
    await save(alice, "member", "Alice's locker code is taped under the desk\n", 0);
    await save(alice, "user", "The team locker room closes at 20:00\n", 0);
    const forBob = await recall(bob, "locker code");
    expect(forBob).toContain("locker room closes");
    expect(forBob).not.toContain("taped under the desk");
    expect(await recall(alice, "locker code")).toContain("taped under the desk");
  });
});
