import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOrganizationWithDefaultSpace } from "../account/bootstrap-user.js";
import type { PrismaClient } from "../database/client.js";
import { createDb } from "../database/client.js";
import { asSystem } from "../database/row-security.js";
import { followRunActivity } from "./run-activity.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE === "1" && databaseUrl ? describe : describe.skip;

describePostgres("run activity", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let ids: { spaceId: string; userId: string; botId: string; threadId: string; taskId: string };

  beforeAll(async () => {
    db = createDb(databaseUrl!);
    system = asSystem(db.prisma);
    const userId = randomUUID();
    const spaceId = randomUUID();
    await system.user.create({
      data: { id: userId, name: "Owner", email: `${userId}@example.com` },
    });
    await createOrganizationWithDefaultSpace(system, {
      orgId: spaceId,
      userId,
      name: "Run activity",
      slug: spaceId,
    });
    const bot = await system.bot.create({
      data: {
        spaceId,
        userId,
        name: "Worker",
        color: "#112233",
        thread: { create: { spaceId, userId } },
      },
      include: { thread: true },
    });
    const threadId = bot.thread!.id;
    const task = await system.task.create({
      data: { spaceId, userId, botId: bot.id, threadId, prompt: "Work", status: "queued" },
    });
    ids = { spaceId, userId, botId: bot.id, threadId, taskId: task.id };
  });

  afterAll(async () => {
    await db.prisma.$disconnect();
  });

  async function working() {
    const stop = new AbortController();
    const realtime = { subscribe: async () => async () => undefined } as never;
    const activity = followRunActivity(db.prisma, realtime, stop.signal);
    const { value } = await activity.next();
    stop.abort();
    await activity.return(undefined);
    return value;
  }

  it("counts runs a bot is working on, not ones waiting on the user", async () => {
    // Other specs share this database, so only the difference this one makes is checked.
    await system.run.updateMany({
      where: { status: { in: ["queued", "leased", "running"] } },
      data: { status: "completed" },
    });
    const run = await system.run.create({
      data: { ...ids, status: "waiting_input", trigger: "chat" },
    });
    expect(await working()).toBe(false);
    await system.run.update({ where: { id: run.id }, data: { status: "running" } });
    expect(await working()).toBe(true);
    await system.run.update({
      where: { id: run.id },
      data: { status: "queued", wakeAt: new Date(Date.now() + 3_600_000) },
    });
    expect(await working()).toBe(false);
    await system.run.update({ where: { id: run.id }, data: { wakeAt: null } });
    expect(await working()).toBe(true);
    await system.run.create({ data: { ...ids, status: "waiting_takeover", trigger: "chat" } });
    expect(await working()).toBe(false);
  });
});
