import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@lares/db";
import {
  asSystem,
  createDb,
  openWaitingItem,
  provisionMessagingIdentity,
  runAsSystem,
} from "@lares/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AWAY_AFTER_MS, awayBrief, seeAway, touchAway } from "./away-brief.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;

const HOUR = 60 * 60_000;
const LEFT = new Date("2030-03-01T09:00:00.000Z");
const at = (ms: number) => new Date(LEFT.getTime() + ms);
const BACK = at(8 * HOUR);

describePostgres("while you were away (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let me: { userId: string; spaceId: string; botId: string; threadId: string };
  let other: typeof me;
  const addresses = [`away-${randomUUID()}@lares.test`, `away-${randomUUID()}@lares.test`] as const;

  beforeAll(async () => {
    db = createDb(url!);
    system = asSystem(db.prisma);
    const provision = async (address: string) => {
      const { userId, spaceId, botId, threadId } = await runAsSystem("away fixture", () =>
        provisionMessagingIdentity(db.prisma, { provider: "email", address }),
      );
      return { userId, spaceId, botId, threadId };
    };
    me = await provision(addresses[0]);
    other = await provision(addresses[1]);
  });

  beforeEach(async () => {
    for (const { userId, spaceId } of [me, other]) {
      await system.awayState.deleteMany({ where: { userId } });
      await system.accountAssistant.deleteMany({ where: { userId } });
      await system.waitingItem.deleteMany({ where: { userId } });
      await system.run.deleteMany({ where: { spaceId } });
      await system.routine.deleteMany({ where: { spaceId } });
      await system.message.deleteMany({ where: { thread: { spaceId } } });
      await system.threadRead.deleteMany({ where: { spaceId } });
      await system.bot.deleteMany({ where: { spaceId, name: { startsWith: "Extra" } } });
      await system.user.update({ where: { id: userId }, data: { awayBrief: true } });
    }
    await system.bot.update({
      where: { id: me.botId },
      data: { name: "Scout", conversationMode: "shared" },
    });
  });

  afterAll(async () => {
    for (const address of addresses) {
      await system.messagingIdentity.deleteMany({ where: { address } });
    }
    for (const fixture of [me, other]) {
      if (!fixture) continue;
      await system.organization.deleteMany({ where: { id: fixture.spaceId } });
      await system.user.deleteMany({ where: { id: fixture.userId } });
    }
    await db?.prisma.$disconnect();
    await db?.pool.end();
  });

  const brief = (now = BACK, userId = me.userId) =>
    runAsSystem("away brief", () => awayBrief(db.prisma, userId, now));
  const touch = (now: Date) =>
    runAsSystem("away touch", () => touchAway(db.prisma, me.userId, now));

  async function chat(name: string) {
    const bot = await system.bot.create({
      data: {
        spaceId: me.spaceId,
        userId: me.userId,
        name,
        color: "#111111",
        thread: { create: { spaceId: me.spaceId, userId: me.userId } },
      },
      include: { thread: true },
    });
    return { ...me, botId: bot.id, threadId: bot.thread!.id };
  }

  /** A run that ended in this chat, with what the bot said and whether it has been read. */
  async function ran(
    target: typeof me,
    options: {
      status?: "completed" | "failed";
      ended?: Date;
      reply?: string | null;
      unread?: boolean;
      userId?: string;
      routine?: string;
    } = {},
  ) {
    const {
      status = "completed",
      ended = at(2 * HOUR),
      reply = "All sorted.",
      unread = true,
    } = options;
    const userId = options.userId ?? target.userId;
    const scope = { spaceId: target.spaceId, botId: target.botId, threadId: target.threadId };
    const task = await system.task.create({
      data: { ...scope, userId, prompt: "report", status: "completed" },
    });
    const routine = options.routine
      ? await system.routine.create({
          data: { ...scope, userId, name: options.routine, prompt: "report", crons: [] },
        })
      : null;
    const run = await system.run.create({
      data: {
        ...scope,
        userId,
        taskId: task.id,
        trigger: routine ? "routine" : "user",
        routineId: routine?.id,
        status,
        error: status === "failed" ? "The site did not answer." : null,
        createdAt: ended,
        completedAt: ended,
      },
    });
    if (reply !== null) {
      const { _max } = await system.message.aggregate({
        where: { threadId: target.threadId },
        _max: { seq: true },
      });
      await system.message.create({
        data: {
          threadId: target.threadId,
          seq: (_max.seq ?? -1) + 1,
          role: "bot",
          runId: run.id,
          blocks: [{ kind: "text", text: reply }],
        },
      });
    }
    const reader = { threadId: target.threadId, userId: target.userId };
    await system.threadRead.upsert({
      where: { threadId_userId: reader },
      create: { ...reader, spaceId: target.spaceId, unread },
      update: { unread },
    });
    return run;
  }

  async function failed(target: typeof me, when = at(2 * HOUR)) {
    const run = await ran(target, { status: "failed", ended: when, reply: null });
    await openWaitingItem(system, { ...target, kind: "failure", subjectId: run.id, now: when });
  }

  async function asked(target: typeof me, when = at(2 * HOUR)) {
    const run = await ran(target, { reply: "Which date?", ended: when, unread: false });
    const message = await system.message.findFirstOrThrow({ where: { runId: run.id } });
    await openWaitingItem(system, { ...target, kind: "reply", subjectId: message.id, now: when });
  }

  it("counts an absence from the last thing the person did, at three hours and not before", async () => {
    await ran(me, { ended: at(HOUR) });
    expect(await brief()).toBeNull();

    await touch(LEFT);
    expect(await brief(at(AWAY_AFTER_MS - 1))).toBeNull();
    // Reading is not activity: an unattended reload leaves the absence as it was.
    expect(await brief(at(AWAY_AFTER_MS))).toMatchObject({ since: LEFT.toISOString() });
    expect(await brief()).toMatchObject({
      since: LEFT.toISOString(),
      done: [{ botName: "Scout" }],
    });
  });

  it("keeps the brief until it is seen, then does not repeat it on any device", async () => {
    await touch(LEFT);
    await ran(me);
    await touch(BACK);
    // Still there after the person started doing things, and for a second look.
    await touch(at(8 * HOUR + 60_000));
    const shown = await brief(at(9 * HOUR));
    expect(shown?.done).toHaveLength(1);

    await runAsSystem("away seen", () =>
      seeAway(db.prisma, me.userId, new Date(shown!.since), at(9 * HOUR)),
    );
    expect(await brief(at(9 * HOUR))).toBeNull();
    // The next absence does not bring the same work back.
    expect(await brief(at(20 * HOUR))).toBeNull();
  });

  it("is seen even when it was read before anything was touched", async () => {
    await touch(LEFT);
    await ran(me);
    const shown = await brief();
    await runAsSystem("away seen", () =>
      seeAway(db.prisma, me.userId, new Date(shown!.since), BACK),
    );
    expect(await brief()).toBeNull();
  });

  it("leaves out work that finished after the person came back", async () => {
    await touch(LEFT);
    await touch(BACK);
    await ran(me, { ended: at(9 * HOUR) });
    expect(await brief(at(10 * HOUR))).toBeNull();
  });

  it("shows nothing when nothing happened, and does not fill that absence in later", async () => {
    await touch(LEFT);
    await touch(BACK);
    // Before they left, read elsewhere, or silent: none of it is news.
    await ran(me, { ended: at(-HOUR) });
    await ran(await chat("Extra read"), { unread: false });
    await ran(await chat("Extra silent"), { reply: null });
    expect(await brief()).toBeNull();
    expect((await system.awayState.findUnique({ where: { userId: me.userId } }))?.awayFrom).toBe(
      null,
    );
  });

  it("splits what needs them, what failed and what got done, a few lines of each", async () => {
    await touch(LEFT);
    await asked(await chat("Extra asks"));
    await failed(await chat("Extra fails"));
    for (const index of [1, 2, 3, 4, 5]) {
      await ran(await chat(`Extra done ${index}`), {
        ended: at(index * 60_000),
        reply: `Finished **part ${index}**.`,
        ...(index === 5 ? { routine: "Morning brief" } : {}),
      });
    }
    // Two runs in one chat are one line.
    await ran(me, { ended: at(30_000) });
    await ran(me, { ended: at(40_000) });

    const result = await brief();
    expect(result?.needs).toMatchObject([{ botName: "Extra asks", need: "reply" }]);
    expect(result?.failed).toMatchObject([
      { botName: "Extra fails", need: "failure", detail: "The site did not answer." },
    ]);
    expect(result?.done.map((line) => line.detail)).toEqual([
      "Morning brief",
      "Finished part 4.",
      "Finished part 3.",
    ]);
    expect(result?.done[1]?.path).toMatch(/^\/app\/[^/?]+\?m=/);
    expect(result?.more).toEqual({ needs: 0, failed: 0, done: 3 });
  });

  it("shows a person only their own work in chats they can open", async () => {
    await touch(LEFT);
    // A teammate's own run in a shared chat of the Space.
    await ran(await chat("Extra teammate"), { userId: other.userId });
    // Another member's private chat, even with a run filed under this person.
    const hidden = await chat("Extra private");
    await system.bot.update({ where: { id: hidden.botId }, data: { conversationMode: "private" } });
    await system.thread.update({
      where: { id: hidden.threadId },
      data: { botId: null, memberBotId: hidden.botId, memberUserId: other.userId },
    });
    await ran(hidden);
    // A snoozed chat stays quiet.
    const snoozed = await chat("Extra snoozed");
    await ran(snoozed);
    await system.threadRead.updateMany({
      where: { threadId: snoozed.threadId, userId: me.userId },
      data: { snoozedUntil: at(24 * HOUR) },
    });
    expect(await brief()).toBeNull();
    expect(await brief(BACK, other.userId)).toBeNull();
  });

  it("comes from the assistant under its current name, or from nobody", async () => {
    await touch(LEFT);
    await ran(me);
    expect((await brief())?.assistant).toBeNull();
    await system.accountAssistant.create({ data: { userId: me.userId, botId: me.botId } });
    await system.bot.update({ where: { id: me.botId }, data: { name: "Juniper" } });
    expect((await brief())?.assistant).toMatchObject({ name: "Juniper", botId: me.botId });
  });

  it("stays off when the person turned it off", async () => {
    await system.user.update({ where: { id: me.userId }, data: { awayBrief: false } });
    await touch(LEFT);
    await ran(me);
    expect(await brief()).toBeNull();
  });
});
