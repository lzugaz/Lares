import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@lares/db";
import { asSystem, createDb, provisionMessagingIdentity, runAsSystem } from "@lares/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  cancelScheduleFromTool,
  createScheduleFromTool,
  updateScheduleFromTool,
} from "../tools/schedule-tools.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;

describePostgres("switching a routine off (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let identity: { userId: string; spaceId: string; botId: string; threadId: string };
  const address = `routine-stop-${randomUUID()}@lares.test`;

  beforeAll(async () => {
    db = createDb(url!);
    system = asSystem(db.prisma);
    const { userId, spaceId, botId, threadId } = await runAsSystem("routine stop fixture", () =>
      provisionMessagingIdentity(db.prisma, { provider: "email", address }),
    );
    identity = { userId, spaceId, botId, threadId };
  });

  afterAll(async () => {
    if (identity) {
      await system.messagingIdentity.deleteMany({ where: { address } });
      await system.organization.deleteMany({ where: { id: identity.spaceId } });
      await system.user.deleteMany({ where: { id: identity.userId } });
    }
    if (db) {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });

  const deps = () => ({
    prisma: system,
    events: {
      append: vi.fn(async () => undefined),
      notify: vi.fn(async () => undefined),
      publishSpaceChange: vi.fn(async () => undefined),
    } as never,
    jobs: { enqueue: vi.fn(async () => undefined), cancel: vi.fn(async () => undefined) } as never,
  });

  async function fixture(name = `Every minute ${randomUUID()}`) {
    const routine = await system.routine.create({
      data: {
        ...identity,
        name,
        prompt: `check ${name}`,
        crons: ["* * * * *"],
        active: true,
        nextRunAt: new Date(Date.now() + 60_000),
      },
    });
    const run = async (status: "queued" | "running" | "waiting_input") => {
      const task = await system.task.create({
        data: { ...identity, prompt: "fixture", status: "queued" },
      });
      return system.run.create({
        data: { ...identity, routineId: routine.id, taskId: task.id, trigger: "routine", status },
      });
    };
    const runs = [await run("queued"), await run("running"), await run("waiting_input")];
    const statuses = async () =>
      (
        await system.run.findMany({
          where: { id: { in: runs.map((row) => row.id) } },
          select: { status: true },
        })
      ).map((row) => row.status);
    return { routine, runs, statuses };
  }

  const scope = () => ({ spaceId: identity.spaceId, botId: identity.botId });

  it("stops the runs that are queued, going or waiting when the bot switches it off", async () => {
    const { routine, statuses } = await fixture();
    await updateScheduleFromTool(deps(), {
      ...scope(),
      userId: identity.userId,
      threadId: identity.threadId,
      routineId: routine.id,
      active: false,
      schedule: {},
    });
    expect(await statuses()).toEqual(["cancelled", "cancelled", "cancelled"]);
  });

  it("stops them when the routine is deleted", async () => {
    const { routine, statuses } = await fixture();
    await cancelScheduleFromTool(deps(), { ...scope(), routineId: routine.id });
    expect(await statuses()).toEqual(["cancelled", "cancelled", "cancelled"]);
  });

  it("refuses to make a replacement for a routine that was switched off", async () => {
    const { routine } = await fixture("Water the plants");
    await system.routine.update({
      where: { id: routine.id },
      data: { active: false, nextRunAt: null },
    });
    const result = await createScheduleFromTool(deps(), {
      ...scope(),
      userId: identity.userId,
      threadId: identity.threadId,
      name: "water the plants",
      prompt: "Remind me to water them.",
      schedule: { cron: "0 9 * * *" },
    });
    expect(result).toHaveProperty("error", expect.stringContaining("switched off"));
  });
});
