import {
  EncryptedSecretStore,
  InstalledMessagingSurface,
  MessagingDelivery,
  TELEGRAM_SECRET_HEADER,
  TelegramBots,
  telegramOwnBot,
} from "@lares/adapters";
import type { Actor } from "@lares/contracts";
import type { PrismaClient } from "@lares/db";
import {
  createDb,
  createThreadEvents,
  issueMessagingLinkCode,
  provisionMessagingIdentity,
  runAsSystem,
} from "@lares/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createMessagingInboundHandler } from "./messaging-inbound.js";

const enabled = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);

const TELEGRAM_ID = 7000000000 + process.pid;
const TOKEN = `${TELEGRAM_ID}:${"a".repeat(35)}`;
const OWNER = 4242;
const STRANGER = 5555;

const update = (id: number, from: number, text: string) => ({
  update_id: id,
  message: {
    message_id: id,
    date: Math.floor(Date.now() / 1000),
    chat: { id: from, type: "private", first_name: "Sam" },
    from: { id: from, is_bot: false, first_name: "Sam" },
    text,
  },
});

describe.skipIf(!enabled)("a person's own Telegram bot (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let db: ReturnType<typeof createDb>;
  let bots: TelegramBots;
  const actors: Actor[] = [];
  const botIds: string[] = [];
  const queue: Array<ReturnType<typeof update>> = [];
  const offsets: unknown[] = [];

  beforeAll(async () => {
    db = createDb(process.env.DATABASE_URL!);
    prisma = db.prisma;
    for (let i = 0; i < 2; i++) {
      const ids = await runAsSystem("telegram fixtures", () =>
        provisionMessagingIdentity(prisma, {
          provider: "telegram-fixture",
          address: `fixture-${process.pid}-${i}`,
        }),
      );
      await runAsSystem("telegram fixtures", () =>
        prisma.messagingIdentity.deleteMany({ where: { botId: ids.botId } }),
      );
      actors.push({
        spaceId: ids.spaceId,
        userId: ids.userId,
        email: "fake@example.test",
        isDeploymentOwner: false,
      });
      botIds.push(ids.botId);
    }
    bots = new TelegramBots({
      prisma,
      secrets: new EncryptedSecretStore("fake-test-encryption-key"),
      jobs: {
        enqueue: vi.fn(async () => undefined),
        enqueueIn: vi.fn(async () => undefined),
        cancel: vi.fn(async () => undefined),
        cancelIn: vi.fn(async () => undefined),
      },
      api: async (_token, method, params) => {
        if (method === "getMe") return { id: TELEGRAM_ID, username: "own_test_bot" };
        if (method !== "getUpdates") return true;
        offsets.push(params.offset);
        // Unconfirmed updates come again, as Telegram's do.
        const next = queue.filter((body) => body.update_id >= Number(params.offset ?? 0));
        // Stands in for Telegram holding the request open.
        if (next.length === 0) await new Promise((resolve) => setTimeout(resolve, 20));
        return next;
      },
    });
  });

  afterAll(async () => {
    await bots?.stopReceiving();
    vi.unstubAllGlobals();
    if (!db) return;
    await runAsSystem("telegram cleanup", async () => {
      await prisma.messagingInstallation.deleteMany({
        where: { userId: { in: actors.map((actor) => actor.userId) } },
      });
      await prisma.organization.deleteMany({
        where: { spaces: { some: { id: { in: actors.map((actor) => actor.spaceId) } } } },
      });
      await prisma.user.deleteMany({ where: { id: { in: actors.map((a) => a.userId) } } });
    });
    await prisma.$disconnect();
    await db.pool.end();
  });

  it("answers only the person who linked it, and keeps the token sealed", async () => {
    // The adapter's own getMe; everything else the poller asks goes through `api` above.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          ok: true,
          result: { id: TELEGRAM_ID, is_bot: true, username: "own_test_bot" },
        }),
      ),
    );
    const [owner, other] = actors as [Actor, Actor];
    await bots.connect(owner, { botId: botIds[0]!, token: TOKEN });
    await expect(bots.connect(other, { botId: botIds[1]!, token: TOKEN })).rejects.toMatchObject({
      code: "TELEGRAM_BOT_IN_USE",
    });
    const row = await runAsSystem("read", () =>
      prisma.messagingInstallation.findFirstOrThrow({ where: { userId: owner.userId } }),
    );
    expect(row.ciphertext).not.toContain(TOKEN);
    expect(await bots.connectionOf(other.userId)).toBeNull();

    const jobs = {
      enqueue: vi.fn(async () => undefined),
      enqueueIn: vi.fn(async () => undefined),
      cancel: vi.fn(async () => undefined),
      cancelIn: vi.fn(async () => undefined),
      pendingUntil: vi.fn(async () => ({ until: null, own: false })),
      lockQueueIn: vi.fn(async () => undefined),
      releaseFollowersIn: vi.fn(async () => undefined),
    };
    const events = createThreadEvents(prisma);
    const recorder = new MessagingDelivery({
      prisma,
      messaging: {} as never,
      events,
      jobs,
      artifacts: { get: vi.fn() },
    });
    const inbound = createMessagingInboundHandler({
      prisma,
      events,
      jobs,
      delivery: { recordIn: recorder.recordIn.bind(recorder), send: vi.fn(async () => undefined) },
      sandbox: {} as never,
      provision: vi.fn(),
      // Even an open line stays silent to strangers on someone's own bot.
      openSignup: true,
    });
    const secret = "fake-poll-secret";
    const surface = new InstalledMessagingSurface(bots, telegramOwnBot(secret), undefined, {
      ownerOnly: true,
    });
    surface.onInbound((event) =>
      runAsSystem("test inbound", async () => {
        if (event.type === "message") await inbound(event);
      }),
    );
    const request = (body: unknown) =>
      new Request("http://lares.invalid/telegram", {
        method: "POST",
        headers: { "content-type": "application/json", [TELEGRAM_SECRET_HEADER]: secret },
        body: JSON.stringify(body),
      });
    const code = async (index: number) =>
      (
        await runAsSystem("issue a code", () =>
          issueMessagingLinkCode(prisma, {
            userId: actors[index]!.userId,
            spaceId: actors[index]!.spaceId,
            botId: botIds[index]!,
          }),
        )
      ).code;

    queue.push(
      update(10, STRANGER, "hello"),
      // Someone else's code links nothing to this person's bot.
      update(11, STRANGER, await code(1)),
      update(12, OWNER, `/start ${await code(0)}`),
      update(13, OWNER, "what is on today?"),
      update(14, STRANGER, "me too"),
    );
    await bots.startPolling({
      deliver: async (id, body) => Boolean((await surface.deliver(id, request(body)))?.ok),
      changed: async () => undefined,
    });
    await vi.waitFor(() => expect(offsets).toContain(15), { timeout: 15_000 });

    const identities = await runAsSystem("read", () =>
      prisma.messagingIdentity.findMany({ where: { provider: "telegram" } }),
    );
    expect(identities.map(({ address, userId }) => ({ address, userId }))).toEqual([
      { address: `${TELEGRAM_ID}:${OWNER}`, userId: owner.userId },
    ]);
    const received = () =>
      runAsSystem("read", () =>
        prisma.message.findMany({
          where: { thread: { botId: { in: botIds } }, role: "user" },
        }),
      );
    expect(await received()).toHaveLength(1);
    // Telegram delivering an update again adds nothing.
    await surface.deliver(row.id, request(update(13, OWNER, "what is on today?")));
    expect(await received()).toHaveLength(1);

    await bots.disconnect(owner);
    expect(await bots.connectionOf(owner.userId)).toBeNull();
    expect(
      await runAsSystem("read", () =>
        prisma.messagingIdentity.count({ where: { provider: "telegram" } }),
      ),
    ).toBe(0);
    await surface.shutdown();
  });
});
