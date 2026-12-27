import { randomBytes } from "node:crypto";
import type { PrismaClient } from "@lares/db";
import { asSystem, createDb, runAsSystem } from "@lares/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { reconcileAssistantSuggestions } from "./assistant-suggestions.js";

// The runtime login applies row-level security as a deployment does; the owner login seeds.
const runtimeUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const enabled =
  process.env.VERIFY_DATABASE && runtimeUrl && migrationUrl && runtimeUrl !== migrationUrl;
const HOUR_MS = 60 * 60 * 1000;

describe.skipIf(!enabled)("the assistant's own ideas (PostgreSQL)", () => {
  const suffix = randomBytes(4).toString("hex");
  const noon = new Date("2026-11-04T12:00:00.000Z");
  const users: string[] = [];
  let owner: ReturnType<typeof createDb>;
  let app: ReturnType<typeof createDb>;
  let system: PrismaClient;

  beforeAll(() => {
    owner = createDb(migrationUrl!);
    app = createDb(runtimeUrl!, { poolMax: 4 });
    system = asSystem(owner.prisma);
  });

  afterAll(async () => {
    if (!owner) return;
    await system.organization.deleteMany({ where: { id: { in: users.map((id) => `${id}-org`) } } });
    await system.user.deleteMany({ where: { id: { in: users } } });
    for (const handle of [owner, app]) {
      await handle.prisma.$disconnect();
      await handle.pool.end();
    }
  });

  /** An account that wrote to its assistant some hours ago, and one other bot. */
  async function account(
    label: string,
    options: {
      level?: string;
      checkIns?: boolean;
      timezone?: string;
      lastWroteHoursAgo?: number;
      ageHours?: number;
    } = {},
  ) {
    const userId = `idea-${label}-${suffix}`;
    const spaceId = `${userId}-space`;
    const organizationId = `${userId}-org`;
    users.push(userId);
    await system.user.create({
      data: {
        id: userId,
        name: label,
        email: `${userId}@lares.test`,
        emailVerified: true,
        timezone: options.timezone ?? "UTC",
      },
    });
    await system.organization.create({
      data: { id: organizationId, name: label, slug: organizationId, createdAt: noon },
    });
    await system.member.create({
      data: { id: `${userId}-member`, organizationId, userId, role: "owner", createdAt: noon },
    });
    await system.space.create({ data: { id: spaceId, organizationId, name: label } });
    await system.spaceMember.upsert({
      where: { spaceId_userId: { spaceId, userId } },
      create: {
        id: `${userId}-seat`,
        spaceId,
        organizationId,
        userId,
        role: "owner",
        createdAt: noon,
      },
      update: {},
    });
    for (const kind of ["wick", "other"]) {
      const botId = `${userId}-${kind}`;
      await system.bot.create({
        data: {
          id: botId,
          spaceId,
          userId,
          name: kind,
          color: "#000",
          checkInLevel: options.level ?? "normal",
          dailyCheckIns: options.checkIns ?? true,
          createdAt: new Date(noon.getTime() - (options.ageHours ?? 24 * 60) * HOUR_MS),
        },
      });
      const threadId = `${botId}-thread`;
      await system.thread.create({ data: { id: threadId, spaceId, userId, botId } });
      const task = await system.task.create({
        data: { spaceId, userId, botId, threadId, prompt: "hello", status: "completed" },
      });
      await system.run.create({
        data: {
          spaceId,
          userId,
          botId,
          threadId,
          taskId: task.id,
          status: "completed",
          trigger: "user",
          createdAt: new Date(noon.getTime() - (options.lastWroteHoursAgo ?? 5) * HOUR_MS),
        },
      });
    }
    await system.accountAssistant.create({ data: { userId, botId: `${userId}-wick` } });
    return userId;
  }

  const sweep = (now: Date) =>
    runAsSystem("test sweep", () =>
      reconcileAssistantSuggestions({
        prisma: app.prisma,
        jobs: { enqueue: vi.fn(async () => undefined) } as never,
        now,
        pageSize: 2,
      }),
    );
  const ideas = async (userId: string) =>
    (
      await system.run.findMany({
        where: { userId, trigger: "routine" },
        select: { botId: true },
      })
    ).map((run) => run.botId);

  it("goes only to assistants whose person is around, awake and wants it", async () => {
    const wanted = await account("wanted");
    const quiet = [
      await account("less", { level: "less" }),
      await account("off", { checkIns: false }),
      await account("asleep", { timezone: "Pacific/Auckland" }),
      await account("away", { lastWroteHoursAgo: 24 * 30 }),
      await account("mid-chat", { lastWroteHoursAgo: 1 }),
      await account("new", { ageHours: 10 }),
    ];

    await sweep(noon);
    // The first idea is still running, so a second sweep adds nothing.
    await sweep(noon);

    expect(await ideas(wanted)).toEqual([`${wanted}-wick`]);
    for (const userId of quiet) expect(await ideas(userId)).toEqual([]);
  });

  it("waits the level's time between ideas", async () => {
    const userId = await account("paced");
    const finish = () =>
      system.run.updateMany({ where: { userId }, data: { status: "completed" } });
    await sweep(noon);
    // Rows are stamped with the real clock; the pace is measured from the sweep's.
    await system.run.updateMany({
      where: { userId, trigger: "routine" },
      data: { createdAt: noon },
    });
    await finish();
    await sweep(new Date(noon.getTime() + 48 * HOUR_MS));
    expect(await ideas(userId)).toHaveLength(1);
    await sweep(new Date(noon.getTime() + 73 * HOUR_MS));
    expect(await ideas(userId)).toHaveLength(2);
  });
});
