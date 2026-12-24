import { randomUUID } from "node:crypto";
import type { MessageBlock } from "@lares/contracts";
import type { PrismaClient } from "@lares/db";
import {
  asSystem,
  createDb,
  createThreadEvents,
  createThreadMessage,
  openWaitingItem,
  pauseRunForInput,
  pauseRunForTakeover,
  provisionMessagingIdentity,
  runAsSystem,
} from "@lares/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import { openCompletionWait } from "./waiting-notices.js";
import { sendWaitingReminders } from "./waiting-reminders.js";
import { waitingStates } from "./waiting-state.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SINCE = new Date("2030-03-01T09:00:00.000Z");
const after = (ms: number) => new Date(SINCE.getTime() + ms);

const APPROVAL: MessageBlock = {
  kind: "ask",
  text: "Send the report to pat@example.test?",
  approvalEffectId: "effect-1",
  actions: [
    { id: "allow", label: "Allow once" },
    { id: "deny", label: "Deny" },
  ],
};
const QUESTION: MessageBlock = { kind: "ask", text: "Which repository?" };
const SECRET: MessageBlock = { kind: "ask", text: "Sign in to the registry", input: "secret" };

describePostgres("waiting reminders (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let identity: { userId: string; spaceId: string; botId: string; threadId: string };
  const address = `waiting-${randomUUID()}@lares.test`;
  const send = vi.fn(async (_message: { title: string; body: string }) => undefined);

  beforeAll(async () => {
    db = createDb(url!);
    system = asSystem(db.prisma);
    const provisioned = await runAsSystem("waiting fixture", () =>
      provisionMessagingIdentity(db.prisma, { provider: "email", address }),
    );
    const { userId, spaceId, botId, threadId } = provisioned;
    identity = { userId, spaceId, botId, threadId };
    await system.bot.update({
      where: { id: botId },
      data: { name: "Scout", notifyOnFinish: true },
    });
  });
  beforeEach(async () => {
    send.mockClear();
    const { userId, threadId } = identity;
    await system.waitingItem.deleteMany({ where: { userId } });
    await system.run.deleteMany({ where: { userId } });
    await system.message.deleteMany({ where: { threadId } });
    await system.threadRead.deleteMany({ where: { threadId } });
    await system.user.update({ where: { id: userId }, data: { timezone: null } });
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
    prisma: db.prisma,
    events: createThreadEvents(db.prisma),
    notifications: { send } as never,
    secretStore: {} as never,
  });
  const pass = (now: Date) => runAsSystem("waiting pass", () => sendWaitingReminders(deps(), now));
  const listed = (now = after(MINUTE)) =>
    runAsSystem("waiting list", () => waitingStates(db.prisma, identity.userId, now));

  async function newRun(data: { status?: "running" | "completed" | "failed" } = {}) {
    const task = await system.task.create({
      data: {
        spaceId: identity.spaceId,
        userId: identity.userId,
        botId: identity.botId,
        threadId: identity.threadId,
        prompt: "report",
        status: "queued",
      },
    });
    const run = await system.run.create({
      data: {
        ...identity,
        taskId: task.id,
        trigger: "user",
        status: data.status ?? "running",
        leaseOwner: "worker-1",
        leaseFence: 1,
        leaseExpiresAt: after(HOUR),
      },
    });
    const attempt = await system.attempt.create({
      data: { runId: run.id, fence: 1, status: "running" },
    });
    return { run, attempt };
  }

  /** Pins an item to a known start, so follow-up times do not depend on the real clock. */
  async function startedAt(subjectId: string, firstAfter = 30 * MINUTE) {
    await system.waitingItem.updateMany({
      where: { subjectId },
      data: { since: SINCE, nextReminderAt: after(firstAfter) },
    });
  }

  async function ask(block: MessageBlock) {
    const { run, attempt } = await newRun();
    await runAsSystem("pause", () =>
      pauseRunForInput(db.prisma, {
        ...identity,
        runId: run.id,
        attemptId: attempt.id,
        leaseOwner: "worker-1",
        leaseFence: 1,
        blocks: [block],
      }),
    );
    await startedAt(run.id);
    return run;
  }

  async function reply(blocks: MessageBlock[], kind: "card" | "reply") {
    const { run } = await newRun({ status: "completed" });
    const message = await runAsSystem("waiting message", () =>
      createThreadMessage(db.prisma, {
        ...identity,
        runId: run.id,
        role: "bot",
        blocks,
      }),
    );
    await openWaitingItem(system, { ...identity, kind, subjectId: message.id });
    await startedAt(message.id);
    return message;
  }

  const titles = () => send.mock.calls.map(([message]) => message.title);

  it.each([
    ["approval", APPROVAL, "Scout is still waiting for your approval"],
    ["answer", QUESTION, "Scout is still waiting for your answer"],
    ["signin", SECRET, "Scout is still waiting for you to sign in"],
  ] as const)("follows up on a run waiting for %s", async (need, block, title) => {
    await ask(block);
    expect(await listed()).toMatchObject([{ need }]);

    await pass(after(29 * MINUTE));
    expect(send).not.toHaveBeenCalled();
    await pass(after(31 * MINUTE));
    expect(titles()).toEqual([title]);
    // An approval's own words can name a recipient; they stay on its card.
    if (need === "approval") expect(JSON.stringify(send.mock.calls)).not.toContain("pat@");
  });

  it("follows up on a takeover before the request expires", async () => {
    const { run, attempt } = await newRun();
    await runAsSystem("pause", () =>
      pauseRunForTakeover(db.prisma, {
        ...identity,
        runId: run.id,
        attemptId: attempt.id,
        leaseOwner: "worker-1",
        leaseFence: 1,
        reason: "Sign in to continue",
      }),
    );
    await startedAt(run.id, 10 * MINUTE);

    await pass(after(11 * MINUTE));
    await pass(after(21 * MINUTE));
    await pass(after(29 * MINUTE));
    expect(titles()).toEqual([
      "Scout still needs you on the screen",
      "Scout still needs you on the screen",
    ]);
  });

  it.each([
    [
      "app connection",
      {
        kind: "app_connect",
        provider: "example",
        name: "Example",
        description: "",
        logo: null,
        status: "pending",
      },
    ],
    [
      "MCP server approval",
      {
        kind: "mcp_approval",
        name: "Example",
        serverId: "server-1",
        transport: "streamable_http",
        endpoint: null,
        needsOAuth: true,
        status: "pending",
      },
    ],
  ] as const)("follows up on an unused %s card until the person writes", async (_name, card) => {
    await reply([card], "card");
    await pass(after(31 * MINUTE));
    expect(titles()).toEqual(["Scout still needs you to connect Example"]);

    await runAsSystem("waiting message", () =>
      createThreadMessage(db.prisma, {
        ...identity,
        role: "user",
        blocks: [{ kind: "text", text: "Not now" }],
      }),
    );
    await pass(after(4 * HOUR + MINUTE));
    expect(send).toHaveBeenCalledOnce();
    expect(await listed()).toEqual([]);
  });

  it("follows up on a question a finished reply left open", async () => {
    await reply([{ kind: "text", text: "Should I send it on Monday?" }], "reply");
    await pass(after(31 * MINUTE));
    expect(titles()).toEqual(["Scout is still waiting for your reply"]);
  });

  it("follows up on a failure until the chat has been read", async () => {
    const { run } = await newRun({ status: "failed" });
    await system.threadRead.create({
      data: { ...identity, botId: undefined, unread: true } as never,
    });
    await openWaitingItem(system, { ...identity, kind: "failure", subjectId: run.id });
    await startedAt(run.id);

    await pass(after(31 * MINUTE));
    expect(titles()).toEqual(["Scout failed and is waiting for you"]);
    await system.threadRead.updateMany({
      where: { threadId: identity.threadId },
      data: { unread: false },
    });
    await pass(after(4 * HOUR + MINUTE));
    expect(send).toHaveBeenCalledOnce();
  });

  it("sends three follow-ups and then stays quiet", async () => {
    await ask(QUESTION);
    for (const at of [31 * MINUTE, 4 * HOUR + MINUTE, 24 * HOUR + MINUTE, 72 * HOUR]) {
      await pass(after(at));
    }
    expect(send).toHaveBeenCalledTimes(3);
    expect(await listed()).toHaveLength(1);
  });

  it("sends one follow-up when two workers pass at once, and none again after a restart", async () => {
    await ask(QUESTION);
    await Promise.all([pass(after(31 * MINUTE)), pass(after(31 * MINUTE))]);
    await pass(after(32 * MINUTE));
    expect(send).toHaveBeenCalledOnce();
  });

  it("combines what is due into one message", async () => {
    await ask(QUESTION);
    await reply([{ kind: "text", text: "Which day?" }], "reply");
    await pass(after(31 * MINUTE));
    expect(titles()).toEqual(["2 things are waiting for you"]);
    expect(send.mock.calls[0]?.[0].body).toBe("Scout: a question, Scout: a reply");
  });

  it.each(["completed", "cancelled", "running"] as const)(
    "stops once the run is %s",
    async (status) => {
      const run = await ask(QUESTION);
      await system.run.update({ where: { id: run.id }, data: { status } });
      await pass(after(31 * MINUTE));
      expect(send).not.toHaveBeenCalled();
      expect(await system.waitingItem.count({ where: { subjectId: run.id } })).toBe(0);
    },
  );

  it("holds a follow-up through the person's night", async () => {
    await system.user.update({
      where: { id: identity.userId },
      data: { timezone: "Asia/Tokyo" },
    });
    await ask(QUESTION);
    // 23:00 in Tokyo, which ends at 08:00 there.
    await pass(new Date("2030-03-01T14:00:00.000Z"));
    expect(send).not.toHaveBeenCalled();
    await pass(new Date("2030-03-01T23:00:00.000Z"));
    expect(send).toHaveBeenCalledOnce();
  });

  it("holds a follow-up while the chat is snoozed", async () => {
    await ask(QUESTION);
    await system.threadRead.deleteMany({ where: { threadId: identity.threadId } });
    await system.threadRead.create({
      data: {
        threadId: identity.threadId,
        userId: identity.userId,
        spaceId: identity.spaceId,
        snoozedUntil: after(2 * HOUR),
      },
    });
    await pass(after(31 * MINUTE));
    expect(send).not.toHaveBeenCalled();
    await pass(after(2 * HOUR + MINUTE));
    expect(send).toHaveBeenCalledOnce();
  });

  it("lists but does not push for a bot whose notifications are off", async () => {
    await system.bot.update({ where: { id: identity.botId }, data: { notifyOnFinish: false } });
    try {
      await ask(QUESTION);
      await pass(after(31 * MINUTE));
      expect(send).not.toHaveBeenCalled();
      expect(await listed()).toHaveLength(1);
    } finally {
      await system.bot.update({ where: { id: identity.botId }, data: { notifyOnFinish: true } });
    }
  });

  it("stops following up when the routine that asked is switched off", async () => {
    const run = await ask(QUESTION);
    const routine = await system.routine.create({
      data: { ...identity, name: "digest", prompt: "digest", crons: ["0 9 * * *"], active: false },
    });
    await system.run.update({ where: { id: run.id }, data: { routineId: routine.id } });
    await pass(after(31 * MINUTE));
    await pass(after(24 * HOUR + MINUTE));
    expect(send).not.toHaveBeenCalled();
    expect(await listed()).toHaveLength(1);
    await system.routine.delete({ where: { id: routine.id } });
  });

  /** A finished turn whose reply is `blocks`, judged by a model that answers `verdict`. */
  async function finishTurn(blocks: MessageBlock[], verdict: string) {
    const { run } = await newRun({ status: "completed" });
    await runAsSystem("waiting message", () =>
      createThreadMessage(db.prisma, { ...identity, runId: run.id, role: "bot", blocks }),
    );
    const judged = vi.fn(async function* () {
      yield { type: "done", text: verdict };
    });
    const ctx = {
      deps: { prisma: system, events: {}, runtime: { run: judged } },
      run,
      runId: run.id,
      bot: { id: identity.botId },
      thread: { id: identity.threadId },
      state: { servingModel: { provider: "example", id: "example-model" } },
    } as unknown as RunContext;
    const reply = blocks.map((block) => (block.kind === "text" ? block.text : "")).join("");
    return { wait: await openCompletionWait(ctx, { reply }), judged };
  }

  it.each([
    ["WAITING", { need: "reply" }, 1],
    ["DONE", null, 0],
    ["I think they are waiting", null, 0],
  ])("reads a plain-text ending judged %s", async (verdict, expected, waiting) => {
    const { wait } = await finishTurn([{ kind: "text", text: "Which day?" }], verdict);
    expect(wait).toEqual(expected);
    expect(await listed(new Date())).toHaveLength(waiting);
  });

  it("asks no model about a quick reply to someone who just wrote", async () => {
    await runAsSystem("waiting message", () =>
      createThreadMessage(db.prisma, {
        ...identity,
        role: "user",
        blocks: [{ kind: "text", text: "Plan it" }],
      }),
    );
    const { wait, judged } = await finishTurn([{ kind: "text", text: "Which day?" }], "WAITING");
    expect(wait).toBeNull();
    expect(judged).not.toHaveBeenCalled();
  });

  it("records an unused connection card without asking a model", async () => {
    const { wait, judged } = await finishTurn(
      [
        {
          kind: "app_connect",
          provider: "example",
          name: "Example",
          description: "",
          logo: null,
          status: "pending",
        },
      ],
      "DONE",
    );
    expect(wait).toEqual({ need: "connect", app: "Example" });
    expect(judged).not.toHaveBeenCalled();
    expect(await listed(new Date())).toMatchObject([{ need: "connect", detail: "Example" }]);
  });
});
