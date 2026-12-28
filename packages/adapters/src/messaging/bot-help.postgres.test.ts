import { randomUUID } from "node:crypto";
import { HELP_BUDGET_SPENT, HELP_MAX_RUNS, HELP_TOO_DEEP } from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { asSystem, createDb, provisionMessagingIdentity, runAsSystem } from "@lares/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { stopThreadRuns } from "../runs/lifecycle/run-stop.js";
import { messageBot } from "./bot-messages.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;

describePostgres("asking other bots for help (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  const owners: Array<{ userId: string; spaceId: string; address: string }> = [];

  beforeAll(() => {
    db = createDb(url!);
    system = asSystem(db.prisma);
  });

  afterAll(async () => {
    for (const { userId, spaceId, address } of owners) {
      await system.messagingIdentity.deleteMany({ where: { address } });
      await system.organization.deleteMany({ where: { id: spaceId } });
      await system.user.deleteMany({ where: { id: userId } });
    }
    await db?.prisma.$disconnect();
    await db?.pool.end();
  });

  const deps = () => ({
    prisma: system,
    events: {
      append: vi.fn(async () => undefined),
      notify: vi.fn(async () => undefined),
      publishSpaceChange: vi.fn(async () => undefined),
    } as never,
    jobs: { enqueue: vi.fn(async () => undefined) } as never,
  });

  async function space() {
    const address = `bot-help-${randomUUID()}@lares.test`;
    const { userId, spaceId, botId, threadId } = await runAsSystem("bot help fixture", () =>
      provisionMessagingIdentity(db.prisma, { provider: "email", address }),
    );
    owners.push({ userId, spaceId, address });
    const assistant = { userId, spaceId, botId, threadId };
    const bot = async (name: string) => {
      const created = await system.bot.create({
        data: { spaceId, userId, name, color: "#000000", thread: { create: { spaceId, userId } } },
        include: { thread: true },
      });
      return { userId, spaceId, botId: created.id, threadId: created.thread!.id };
    };
    return { assistant, bot };
  }

  type Chat = Awaited<ReturnType<typeof space>>["assistant"];

  /** A run a person's message would have started in this chat. */
  async function personRun(chat: Chat) {
    const task = await system.task.create({
      data: { ...chat, prompt: "fixture", status: "queued" },
    });
    return system.run.create({
      data: { ...chat, taskId: task.id, trigger: "user", status: "running" },
    });
  }

  /** Sends from a running run and starts the woken run, as the executor would. */
  async function send(
    from: { id: string; botId: string },
    to: Chat,
    intent: "request" | "result" | "fyi" = "request",
  ) {
    await system.run.update({ where: { id: from.id }, data: { status: "running" } });
    const run = await system.run.findUniqueOrThrow({ where: { id: from.id } });
    const sent = await messageBot(
      deps(),
      run,
      { id: run.botId, name: "Sender" },
      { bot_id: to.botId, message: "help", intent },
    );
    if (!sent.ok) return { error: sent.error };
    const woken = await system.run.findFirstOrThrow({
      where: { threadId: to.threadId, status: "queued" },
      orderBy: { createdAt: "desc" },
    });
    await system.run.update({ where: { id: woken.id }, data: { status: "running" } });
    return { run: woken };
  }

  const status = async (run: { id: string }) =>
    (await system.run.findUniqueOrThrow({ where: { id: run.id } })).status;

  it("reaches no bot of another Space", async () => {
    const mine = await space();
    const theirs = await space();
    const other = await theirs.bot("Analyst");
    const run = await personRun(mine.assistant);
    const sent = await send(run, other);
    expect(sent.error).toContain("no bot found");
    expect(sent.error).not.toContain("Analyst");
    expect(await system.run.count({ where: { threadId: other.threadId } })).toBe(0);
  });

  it("refuses to ask further down than three bots", async () => {
    const { assistant, bot } = await space();
    const [a, b, c, d] = [await bot("A"), await bot("B"), await bot("C"), await bot("D")];
    let run = await personRun(assistant);
    for (const next of [a, b, c]) run = (await send(run, next)).run!;
    expect((await send(run, d)).error).toBe(HELP_TOO_DEEP);
    // Answering is not asking.
    expect((await send(run, b, "result")).run).toBeDefined();
  });

  it("caps the bot traffic one request can start, but not a person's next one", async () => {
    const { assistant, bot } = await space();
    const analyst = await bot("Analyst");
    const run = await personRun(assistant);
    for (let index = 0; index < HELP_MAX_RUNS; index++) {
      expect((await send(run, analyst)).run).toBeDefined();
    }
    expect((await send(run, analyst)).error).toBe(HELP_BUDGET_SPENT);
    expect((await send(await personRun(assistant), analyst)).run).toBeDefined();
  });

  it("stops the help a chat asked for, all the way down, and nothing else", async () => {
    const { assistant, bot } = await space();
    const [analyst, writer] = [await bot("Analyst"), await bot("Writer")];
    const asking = await personRun(assistant);
    const helper = (await send(asking, analyst)).run!;
    const helpersHelper = (await send(helper, writer)).run!;
    // The asker has finished its turn; the person's own work in the helper's chat goes on.
    await system.run.update({ where: { id: asking.id }, data: { status: "completed" } });
    const own = await personRun(writer);

    await stopThreadRuns(deps(), assistant, {
      kind: "bot",
      botId: assistant.botId,
      threadId: assistant.threadId,
    });

    expect([await status(helper), await status(helpersHelper)]).toEqual(["cancelled", "cancelled"]);
    expect(await status(own)).toBe("running");
  });

  it("leaves the asker's work on an answer when the helper's chat is stopped", async () => {
    const { assistant, bot } = await space();
    const analyst = await bot("Analyst");
    const helper = (await send(await personRun(assistant), analyst)).run!;
    const onAnswer = (await send(helper, assistant, "result")).run!;

    await stopThreadRuns(deps(), analyst, {
      kind: "bot",
      botId: analyst.botId,
      threadId: analyst.threadId,
    });

    expect(await status(helper)).toBe("cancelled");
    expect(await status(onAnswer)).toBe("running");
  });
});
