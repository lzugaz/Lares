import { randomBytes } from "node:crypto";
import type { PrismaClient } from "@lares/db";
import { asSystem, createDb, runAsSystem } from "@lares/db";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { reconcileUnaskedMessages } from "./write-first.js";

// The runtime login applies row-level security as a deployment does; the owner login seeds.
const runtimeUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const enabled =
  process.env.VERIFY_DATABASE && runtimeUrl && migrationUrl && runtimeUrl !== migrationUrl;
const HOUR_MS = 60 * 60 * 1000;

type BotSetup = {
  level?: string;
  checkIns?: boolean;
  instructions?: string;
  /** Hours before noon the person last wrote to it; null when they never did. */
  wrote?: number | null;
  ageHours?: number;
};

type Turn = { bot: string; at: Date; thread: string };

describe.skipIf(!enabled)("bots writing first (PostgreSQL)", () => {
  const suffix = randomBytes(4).toString("hex");
  const noon = new Date("2026-11-04T12:00:00.000Z");
  const later = (hours: number) => new Date(noon.getTime() + hours * HOUR_MS);
  const users: string[] = [];
  let owner: ReturnType<typeof createDb>;
  let app: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let seq = 0;

  beforeAll(() => {
    owner = createDb(migrationUrl!);
    app = createDb(runtimeUrl!, { poolMax: 4 });
    system = asSystem(owner.prisma);
  });

  // Each test sweeps only its own accounts.
  afterEach(async () => {
    const ids = users.splice(0);
    await system.organization.deleteMany({ where: { id: { in: ids.map((id) => `${id}-org`) } } });
    await system.user.deleteMany({ where: { id: { in: ids } } });
  });

  afterAll(async () => {
    for (const handle of [owner, app]) {
      await handle?.prisma.$disconnect();
      await handle?.pool.end();
    }
  });

  async function person(id: string, timezone: string) {
    users.push(id);
    await system.user.create({
      data: { id, name: id, email: `${id}@lares.test`, emailVerified: true, timezone },
    });
  }

  async function wrote(userId: string, botId: string, threadId: string, at: Date) {
    const spaceId = `${userId}-space`;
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
        createdAt: at,
      },
    });
  }

  /** An account whose `wick` is the assistant; every bot by default was written to today. */
  async function account(
    label: string,
    bots: Record<string, BotSetup> = { wick: {} },
    timezone = "UTC",
  ) {
    const userId = `first-${label}-${suffix}`;
    const spaceId = `${userId}-space`;
    const organizationId = `${userId}-org`;
    await person(userId, timezone);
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
    for (const [kind, setup] of Object.entries(bots)) {
      const botId = `${userId}-${kind}`;
      await system.bot.create({
        data: {
          id: botId,
          spaceId,
          userId,
          name: kind,
          color: "#000",
          instructions: setup.instructions ?? "Keep an eye on the garden.",
          checkInLevel: setup.level ?? "normal",
          dailyCheckIns: setup.checkIns ?? true,
          createdAt: later(-(setup.ageHours ?? 24 * 60)),
        },
      });
      const threadId = `${botId}-thread`;
      await system.thread.create({ data: { id: threadId, spaceId, userId, botId } });
      if (setup.wrote !== null) await wrote(userId, botId, threadId, later(-(setup.wrote ?? 5)));
    }
    if (bots.wick) {
      await system.accountAssistant.create({ data: { userId, botId: `${userId}-wick` } });
    }
    return userId;
  }

  const sweep = (now: Date) =>
    runAsSystem("test sweep", () =>
      reconcileUnaskedMessages({
        prisma: app.prisma,
        jobs: { enqueue: vi.fn(async () => undefined) } as never,
        now,
        pageSize: 2,
      }),
    );

  /** Ends every queued turn, with a message or with the silent decline that leaves none. */
  async function finish(userId: string, outcome: "says" | "declines" | "fails"): Promise<Turn[]> {
    const queued = await system.run.findMany({
      where: { userId, status: "queued" },
      include: { task: true },
    });
    for (const run of queued) {
      await system.run.update({
        where: { id: run.id },
        data: { status: outcome === "fails" ? "failed" : "completed" },
      });
      if (outcome !== "says") continue;
      seq += 1;
      await system.message.create({
        data: {
          threadId: run.threadId,
          runId: run.id,
          botId: run.botId,
          role: "bot",
          seq,
          blocks: [],
        },
      });
    }
    return queued.map((run) => ({
      bot: run.botId.split("-").at(-1)!,
      at: run.createdAt,
      thread: run.threadId,
    }));
  }

  /** Sweeps every hour, as the reconciler does, and returns the turns the person's bots got. */
  async function live(
    userId: string,
    fromHour: number,
    toHour: number,
    outcome: "says" | "declines" | "fails",
  ) {
    const turns: Turn[] = [];
    for (let hour = fromHour; hour < toHour; hour += 1) {
      await sweep(later(hour));
      turns.push(...(await finish(userId, outcome)));
    }
    return turns;
  }

  const inAnyDay = (turns: Turn[]) =>
    Math.max(
      0,
      ...turns.map(
        (turn) =>
          turns.filter((other) => {
            const gap = other.at.getTime() - turn.at.getTime();
            return gap >= 0 && gap < 24 * HOUR_MS;
          }).length,
      ),
    );
  const gaps = (turns: Turn[]) =>
    turns.slice(1).map((turn, i) => (turn.at.getTime() - turns[i]!.at.getTime()) / HOUR_MS);

  it("goes only to people who are around, awake and want it", async () => {
    const wanted = await account("wanted");
    const quiet = [
      await account("never", { wick: { checkIns: false } }),
      await account("asleep", { wick: {} }, "Pacific/Auckland"),
      await account("away", { wick: { wrote: 24 * 30 } }),
      await account("midchat", { wick: { wrote: 1 } }),
      await account("new", { wick: { ageHours: 10 } }),
    ];
    const less = await account("less", { wick: { level: "less" } });

    await sweep(noon);
    // The first is still running, so a second sweep adds nothing.
    await sweep(noon);

    expect(await finish(wanted, "says")).toHaveLength(1);
    expect(await finish(less, "says")).toHaveLength(1);
    for (const userId of quiet) expect(await finish(userId, "says")).toEqual([]);
  });

  it("keeps one person's bots within the daily limit, apart and in the daytime", async () => {
    const bots = Object.fromEntries(
      ["wick", "ada", "bo", "cy", "di", "ed"].map((name) => [name, {}]),
    );
    const userId = await account("busy", bots);
    const turns = await live(userId, 0, 72, "says");

    expect(inAnyDay(turns)).toBeLessThanOrEqual(3);
    expect(Math.min(...gaps(turns))).toBeGreaterThanOrEqual(3);
    for (const turn of turns) {
      expect(turn.at.getUTCHours()).toBeGreaterThanOrEqual(9);
      expect(turn.at.getUTCHours()).toBeLessThan(20);
    }
    expect(turns[0]!.bot).toBe("wick");
    // Every bot gets its turn, not only the assistant.
    expect(new Set(turns.map((turn) => turn.bot)).size).toBe(6);
  });

  it("writes about daily for the assistant and every other day for another bot", async () => {
    const userId = await account("paced", { wick: {}, ada: {} });
    // They answer each time, so nothing slows down.
    const turns: Turn[] = [];
    for (let day = 0; day < 6; day += 1) {
      const got = await live(userId, day * 24, day * 24 + 24, "says");
      for (const turn of got) {
        await wrote(
          userId,
          `${userId}-${turn.bot}`,
          turn.thread,
          new Date(turn.at.getTime() + 60_000),
        );
      }
      turns.push(...got);
    }
    // Six days from noon touch seven mornings.
    expect(turns.filter((turn) => turn.bot === "wick")).toHaveLength(7);
    expect(turns.filter((turn) => turn.bot === "ada")).toHaveLength(3);
  });

  it("halves a bot's pace after three unanswered messages, until the person writes", async () => {
    const userId = await account("ignored");
    const turns = await live(userId, 0, 24 * 7, "says");
    // Days 0, 1 and 2, then every other day: 4 and 6.
    expect(
      turns.map((turn) => Math.round((turn.at.getTime() - noon.getTime()) / 86_400_000)),
    ).toEqual([0, 1, 2, 4, 6]);

    await wrote(userId, `${userId}-wick`, `${userId}-wick-thread`, later(24 * 7 - 6));
    const after = await live(userId, 24 * 7, 24 * 10, "says");
    expect(after).toHaveLength(3);
  });

  it("tries again after declining, but only so often a day", async () => {
    const bots = Object.fromEntries(
      ["wick", "ada", "bo", "cy", "di", "ed"].map((name) => [name, {}]),
    );
    const one = await account("declines", { wick: {} });
    const many = await account("declines-many", bots);
    const turns: Turn[] = [];
    const crowd: Turn[] = [];
    for (let hour = 0; hour < 48; hour += 1) {
      await sweep(later(hour));
      turns.push(...(await finish(one, "declines")));
      crowd.push(...(await finish(many, "declines")));
    }
    expect(inAnyDay(turns)).toBe(2);
    expect(Math.min(...gaps(turns))).toBeGreaterThanOrEqual(4);
    expect(inAnyDay(crowd)).toBe(6);
  });

  it("leaves a bot be after a failure, and for a week after two", async () => {
    const userId = await account("broken");
    const turns = await live(userId, 0, 24 * 9, "fails");
    expect(
      turns.map((turn) => Math.floor((turn.at.getTime() - noon.getTime()) / 86_400_000)),
    ).toEqual([0, 1, 8]);
  });

  it("is held by a fresh unanswered question, not by an old one", async () => {
    const userId = await account("asked");
    await sweep(noon);
    await finish(userId, "says");
    await system.run.updateMany({
      where: { userId, trigger: "routine" },
      data: { status: "waiting_input" },
    });
    await sweep(later(21));
    expect(await finish(userId, "says")).toEqual([]);
    await sweep(later(25));
    expect(await finish(userId, "says")).toHaveLength(1);
  });

  it("asks a bot with no job what to do, once, and leaves one with nothing to go on", async () => {
    const userId = await account("jobless", {
      blank: { instructions: "", wrote: null, ageHours: 48 },
      stale: { wrote: null },
      // Keeps the person around without being due itself.
      other: { checkIns: false },
    });
    const turns = await live(userId, 0, 24 * 5, "says");
    expect(turns.map((turn) => turn.bot)).toEqual(["blank"]);
    const task = await system.task.findFirstOrThrow({ where: { botId: `${userId}-blank` } });
    expect(task.prompt).toContain("You have no job yet");
  });

  it("speaks first in a group, as the member that spoke last", async () => {
    const userId = await account("group", {
      ada: { checkIns: true, wrote: null, instructions: "" },
      bo: { wrote: null, instructions: "" },
    });
    const spaceId = `${userId}-space`;
    const groupId = `${userId}-group`;
    const threadId = `${groupId}-thread`;
    await system.chatGroup.create({ data: { id: groupId, spaceId, userId, name: "Home" } });
    for (const name of ["ada", "bo"]) {
      await system.chatGroupMember.create({ data: { groupId, botId: `${userId}-${name}` } });
    }
    await system.thread.create({ data: { id: threadId, spaceId, userId, groupId } });
    await system.message.create({
      data: { threadId, botId: `${userId}-bo`, role: "bot", seq: 0, blocks: [] },
    });
    await wrote(userId, `${userId}-ada`, threadId, later(-5));

    const turns = await live(userId, 0, 8, "says");
    expect(turns.filter((turn) => turn.thread === threadId).map((turn) => turn.bot)).toEqual([
      "bo",
    ]);
  });

  it("keeps a shared chat to shared work, and never a member's own notes", async () => {
    const userId = await account("shared");
    const botId = `${userId}-wick`;
    const spaceId = `${userId}-space`;
    const guest = `${userId}-guest`;
    await person(guest, "UTC");
    await system.member.create({
      data: {
        id: `${guest}-member`,
        organizationId: `${userId}-org`,
        userId: guest,
        role: "member",
        createdAt: noon,
      },
    });
    await system.spaceMember.create({
      data: {
        id: `${guest}-seat`,
        spaceId,
        organizationId: `${userId}-org`,
        userId: guest,
        role: "member",
        createdAt: noon,
      },
    });
    // Two people read it: no ideas.
    await sweep(noon);
    expect(await finish(userId, "says")).toEqual([]);

    for (const [title, memberUserId] of [
      ["Shared fence repair", null],
      ["Guest's surprise party", guest],
    ] as const) {
      await system.scratchpadItem.create({
        data: {
          spaceId,
          botId,
          userId: memberUserId ?? userId,
          memberUserId,
          title,
          status: "open",
          updatedAt: later(-24),
        },
      });
    }
    await sweep(noon);
    const task = await system.task.findFirstOrThrow({
      where: { botId, runs: { some: { trigger: "routine" } } },
    });
    expect(task.prompt).toContain("Shared fence repair");
    expect(task.prompt).not.toContain("surprise");
  });
});
