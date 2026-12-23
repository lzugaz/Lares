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

  it("stops an hourly routine's run, what it handed on and what it set up", async () => {
    const made = (await createScheduleFromTool(deps(), {
      ...scope(),
      userId: identity.userId,
      threadId: identity.threadId,
      name: `Hourly ${randomUUID()}`,
      prompt: "Spend ten minutes checking the queue.",
      schedule: { every: 1, unit: "hours" },
    })) as { routineId: string };
    const run = async (data: {
      routineId?: string;
      delegatedFromRunId?: string;
      trigger: string;
      status: "completed" | "running" | "queued";
    }) => {
      const task = await system.task.create({
        data: { ...identity, prompt: "fixture", status: "queued" },
      });
      return system.run.create({ data: { ...identity, taskId: task.id, ...data } });
    };
    const going = await run({ routineId: made.routineId, trigger: "routine", status: "running" });
    const helper = await run({
      delegatedFromRunId: going.id,
      trigger: "background_helper",
      status: "completed",
    });
    const helperResult = await run({
      delegatedFromRunId: helper.id,
      trigger: "helper_result",
      status: "queued",
    });
    const fromRun = {
      ...scope(),
      userId: identity.userId,
      threadId: identity.threadId,
      runId: going.id,
    };
    await expect(
      createScheduleFromTool(deps(), {
        ...fromRun,
        name: "Another hourly one",
        prompt: "Keep checking the queue.",
        schedule: { every: 1, unit: "hours" },
      }),
    ).resolves.toHaveProperty("error", expect.stringContaining("one-time follow-up"));
    const followUp = (await createScheduleFromTool(deps(), {
      ...fromRun,
      name: "Look again",
      prompt: "Look at the queue again.",
      schedule: { delayMinutes: 10 },
    })) as { routineId: string };
    const queuedFollowUp = await run({
      routineId: followUp.routineId,
      trigger: "routine",
      status: "queued",
    });

    const stop = deps();
    await updateScheduleFromTool(stop, {
      ...scope(),
      userId: identity.userId,
      threadId: identity.threadId,
      routineId: made.routineId,
      active: false,
      schedule: {},
    });

    const statuses = await system.run.findMany({
      where: { id: { in: [going.id, helperResult.id, queuedFollowUp.id] } },
      select: { status: true },
    });
    expect(statuses.map((row) => row.status)).toEqual(["cancelled", "cancelled", "cancelled"]);
    const rows = await system.routine.findMany({
      where: { id: { in: [made.routineId, followUp.routineId] } },
      select: { active: true, nextRunAt: true },
    });
    expect(rows).toEqual([
      { active: false, nextRunAt: null },
      { active: false, nextRunAt: null },
    ]);
  });
});
