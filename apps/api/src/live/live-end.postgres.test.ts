import type { Actor } from "@lares/contracts";
import { LIVE_IDLE_MS, LIVE_TTL_MS, liveClientNonce } from "@lares/core";
import {
  createDb,
  createRepos,
  createThreadEvents,
  provisionMessagingIdentity,
  runAsSystem,
  runAsTenant,
} from "@lares/db";
import { createRouterClient } from "@orpc/server";
import { describe, expect, it } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";
import { resolveThreadTarget } from "../threads/thread-target.js";

const enabled = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);

/** A bot's chat with a Live session on it, and the client its person ends it from. */
async function withLive(
  check: (live: Awaited<ReturnType<typeof setup>>) => Promise<void>,
): Promise<void> {
  const { prisma, pool } = createDb(process.env.DATABASE_URL!);
  const identity = await runAsSystem("test fixture", () =>
    provisionMessagingIdentity(prisma, {
      provider: "sendblue",
      address: `live-fixture-${crypto.randomUUID()}`,
    }),
  );
  const actor: Actor = { ...identity, email: "fixture@example.test", isDeploymentOwner: false };
  try {
    await runAsTenant(actor, async () => check(await setup(prisma, actor)));
  } finally {
    await runAsSystem("test cleanup", async () => {
      await prisma.organization.deleteMany({
        where: { spaces: { some: { id: identity.spaceId } } },
      });
      await prisma.user.deleteMany({ where: { id: identity.userId } });
    });
    await prisma.$disconnect();
    await pool.end();
  }
}

async function setup(prisma: ReturnType<typeof createDb>["prisma"], actor: Actor) {
  const bot = await createRepos(prisma).createBot(actor, {
    name: "Helper",
    description: "",
    instructions: "",
    notifyOnFinish: true,
  });
  const { threadId } = await resolveThreadTarget(prisma, actor, { botId: bot.id });
  const session = await prisma.liveSession.create({
    data: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      botId: bot.id,
      threadId,
      deviceId: "device",
      expiresAt: new Date(Date.now() + LIVE_TTL_MS),
      lastActiveAt: new Date(),
    },
  });
  const scope = { spaceId: actor.spaceId, userId: actor.userId, botId: bot.id };
  let seq = 0;
  const message = async (clientNonce?: string) => {
    seq += 1;
    return prisma.message.create({
      data: {
        threadId,
        seq,
        role: "user",
        authorUserId: actor.userId,
        blocks: [{ kind: "text", text: "Sample request" }],
        clientNonce,
      },
    });
  };
  const spoken = () => message(liveClientNonce(session.id, crypto.randomUUID()));
  const run = async (data: {
    status: string;
    trigger: string;
    sourceMessageId?: string;
    delegatedFromRunId?: string;
  }) => {
    const task = await prisma.task.create({
      data: { ...scope, threadId, prompt: "Sample task", status: data.status },
    });
    return prisma.run.create({ data: { ...scope, threadId, taskId: task.id, ...data } });
  };
  const client = createRouterClient(
    createRouter({
      prisma,
      env: {},
      events: createThreadEvents(prisma),
      jobs: { enqueue: async () => undefined },
      connectors: { managedProviders: () => [] },
      liveDevices: {
        connected: async (_userId: string, deviceId: string) => ({ deviceId, platform: "win32" }),
      },
    } as unknown as RouterDeps),
    { context: { actor } },
  );
  const status = async (id: string) =>
    (await prisma.run.findUniqueOrThrow({ where: { id } })).status;
  return { prisma, client, session, threadId, botId: bot.id, actor, message, spoken, run, status };
}

describe.skipIf(!enabled)("starting Live (PostgreSQL)", () => {
  it("starts from the caller's own request, and ends the session before it", () =>
    withLive(async (live) => {
      const { sessionId } = await live.client.live.start({ botId: live.botId, deviceId: null });

      const sessions = await live.prisma.liveSession.findMany({
        where: { userId: live.actor.userId, endedAt: null },
      });
      expect(sessions.map((session) => session.id)).toEqual([sessionId]);
      expect(sessions[0]?.deviceId).toBe("this-computer");
    }));
});

describe.skipIf(!enabled)("ending Live (PostgreSQL)", () => {
  it("stops only the work Live's own requests started", () =>
    withLive(async (live) => {
      const spoken = await live.run({
        status: "running",
        trigger: "user",
        sourceMessageId: (await live.spoken()).id,
      });
      const delegated = await live.run({
        status: "queued",
        trigger: "bot_message",
        delegatedFromRunId: spoken.id,
      });
      const typed = await live.run({
        status: "queued",
        trigger: "user",
        sourceMessageId: (await live.message("typed")).id,
      });
      const routine = await live.run({ status: "running", trigger: "routine" });
      const steer = async (messageId: string) =>
        live.prisma.steeringMessage.create({
          data: { messageId, botId: live.botId, userId: live.actor.userId, runId: spoken.id },
        });
      const typedLater = await steer((await live.message("typed-later")).id);
      const spokenLater = await steer((await live.spoken()).id);

      await live.client.live.end({ sessionId: live.session.id });

      expect(await live.status(spoken.id)).toBe("cancelled");
      expect(await live.status(delegated.id)).toBe("cancelled");
      expect(await live.status(typed.id)).toBe("queued");
      expect(await live.status(routine.id)).toBe("running");
      const steering = await live.prisma.steeringMessage.findMany({
        where: { id: { in: [typedLater.id, spokenLater.id] } },
      });
      // The typed follow-up gets a run of its own once nothing holds the chat.
      expect(steering.map((row) => row.id)).toEqual([typedLater.id]);
      expect(steering[0]?.runId).not.toBe(spoken.id);
    }));

  it("gives a typed follow-up that joined a spoken run a run of its own", () =>
    withLive(async (live) => {
      const spoken = await live.run({
        status: "running",
        trigger: "user",
        sourceMessageId: (await live.spoken()).id,
      });
      const typed = await live.message("typed-later");
      await live.prisma.steeringMessage.create({
        data: {
          messageId: typed.id,
          botId: live.botId,
          userId: live.actor.userId,
          runId: spoken.id,
        },
      });

      await live.client.live.end({ sessionId: live.session.id });

      expect(
        await live.prisma.run.findFirst({ where: { sourceMessageId: typed.id } }),
      ).toMatchObject({ status: "queued", trigger: "follow_up" });
    }));

  it("does not idle out while the bot works on a spoken request", () =>
    withLive(async (live) => {
      const nearlyIdle = new Date(Date.now() - LIVE_IDLE_MS + 30_000);
      const lastActive = async () =>
        (await live.prisma.liveSession.findUniqueOrThrow({ where: { id: live.session.id } }))
          .lastActiveAt;
      const age = () =>
        live.prisma.liveSession.update({
          where: { id: live.session.id },
          data: { lastActiveAt: nearlyIdle },
        });

      await age();
      await live.client.live.renew({ sessionId: live.session.id });
      expect(await lastActive()).toEqual(nearlyIdle);

      await live.run({
        status: "running",
        trigger: "user",
        sourceMessageId: (await live.spoken()).id,
      });
      await live.client.live.renew({ sessionId: live.session.id });
      expect((await lastActive()).getTime()).toBeGreaterThan(nearlyIdle.getTime());
    }));
});
