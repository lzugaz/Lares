import type { Actor, MessageBlock } from "@lares/contracts";
import { createDb, createThreadMessage, runAsSystem, runAsTenant } from "@lares/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { querySpaceSearch } from "./search.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres.each([false, true])(
  "message search access (PostgreSQL), encrypted: %s",
  (encryptContent) => {
    const suffix = `${process.pid}-${Date.now()}-${Number(encryptContent)}`;
    const id = (name: string) => `msg-search-${name}-${suffix}`;
    const userId = id("user");
    const otherId = id("other");
    const organizationId = id("org");
    const spaceId = id("space");
    const elsewhereId = id("elsewhere");
    const actorFor = (user: string, space = spaceId): Actor => ({
      userId: user,
      spaceId: space,
      email: `${user}@lares.test`,
      isDeploymentOwner: false,
    });
    const me = actorFor(userId);
    let db: ReturnType<typeof createDb>;

    const system = <T>(work: () => Promise<T>) => runAsSystem("test fixture", work);
    const search = (query: string, actor = me, cursor?: string) =>
      runAsTenant(actor, () => querySpaceSearch(db.prisma, actor, query, { cursor }));
    const found = async (query: string, actor = me) =>
      (await search(query, actor)).hits.filter((hit) => hit.messageId).map((hit) => hit.messageId);
    const say = (threadId: string, ...blocks: MessageBlock[]) =>
      system(async () => {
        const message = await createThreadMessage(db.prisma, { threadId, role: "bot", blocks });
        return message.id;
      });
    const text = (value: string): MessageBlock => ({ kind: "text", text: value });
    const thread = async (
      name: string,
      data: { botId?: string; memberBotId?: string; memberUserId?: string; space?: string },
    ) => {
      const { space = spaceId, ...rest } = data;
      await db.prisma.thread.create({
        data: { id: id(name), spaceId: space, userId, ...rest },
      });
      return id(name);
    };
    const bot = async (name: string, conversationMode = "shared", space = spaceId) => {
      await db.prisma.bot.create({
        data: { id: id(name), spaceId: space, userId, name, color: "ink", conversationMode },
      });
      return id(name);
    };
    const threads: Record<string, string> = {};

    beforeAll(() =>
      system(async () => {
        db = createDb(databaseUrl!, { encryptContent });
        const { prisma } = db;
        for (const user of [userId, otherId])
          await prisma.user.create({
            data: { id: user, name: user, email: `${user}@lares.test`, emailVerified: false },
          });
        await prisma.organization.create({
          data: { id: organizationId, name: "S", slug: organizationId, createdAt: new Date() },
        });
        for (const space of [spaceId, elsewhereId])
          await prisma.space.create({ data: { id: space, organizationId, name: space } });
        threads.shared = await thread("shared", { botId: await bot("shared") });
        const secret = await bot("secret", "private");
        // A private bot's own thread is the old shared chat, which nobody opens any more.
        threads.old = await thread("old", { botId: secret });
        threads.mine = await thread("mine", { memberBotId: secret, memberUserId: userId });
        threads.theirs = await thread("theirs", { memberBotId: secret, memberUserId: otherId });
        const gone = await bot("gone");
        threads.archived = await thread("archived", { botId: gone });
        await prisma.bot.update({ where: { id: gone }, data: { archivedAt: new Date() } });
        threads.elsewhere = await thread("elsewhere", {
          botId: await bot("far", "shared", elsewhereId),
          space: elsewhereId,
        });
      }),
    );

    afterAll(() =>
      system(async () => {
        await db.prisma.organization.deleteMany({ where: { id: organizationId } });
        await db.prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } });
        await db.prisma.$disconnect();
        await db.pool.end();
      }),
    );

    it("finds only chats the member can open", async () => {
      const shared = await say(threads.shared!, text("zebra in the shared chat"));
      const mine = await say(threads.mine!, text("zebra in my private chat"));
      const theirs = await say(threads.theirs!, text("zebra in their private chat"));
      await say(threads.old!, text("zebra before the bot turned private"));
      await say(threads.archived!, text("zebra with an archived bot"));
      await say(threads.elsewhere!, text("zebra in another space"));

      expect((await found("zebra")).sort()).toEqual([shared, mine].sort());
      expect((await found("zebra", actorFor(otherId))).sort()).toEqual([shared, theirs].sort());
    });

    it("leaves out what the chat does not show, and deleted messages", async () => {
      const shown = await say(threads.shared!, text("okapi report"), {
        kind: "steps",
        steps: [{ label: "gnu lookup", count: 1, note: "gnu reasoning" }],
      });
      await say(threads.shared!, { kind: "delivery" }, text("okapi wake-up prompt"));
      await say(threads.shared!, { kind: "progress", text: "gnu progress" });
      const deleted = await say(threads.shared!, text("okapi to delete"));
      await system(async () => {
        await db.prisma.message.delete({ where: { id: deleted } });
      });
      expect(await found("okapi")).toEqual([shown]);
      expect(await found("gnu")).toEqual([]);
    });

    it("finds Japanese, Chinese and Thai from inside a sentence", async () => {
      const japanese = await say(threads.shared!, text("明日のミーティングは三時からです"));
      const chinese = await say(threads.shared!, text("我们下周发布新版本"));
      const thai = await say(threads.shared!, text("พรุ่งนี้เรามีประชุมที่สำนักงาน"));
      expect(await found("ミーティング")).toEqual([japanese]);
      expect(await found("三時")).toEqual([japanese]);
      expect(await found("发布")).toEqual([chinese]);
      expect(await found("版")).toEqual([chinese]);
      expect(await found("ประชุม")).toEqual([thai]);
      expect(await found("ที่สำนัก")).toEqual([thai]);
    });

    it("keeps a full page of messages beside many name matches", async () => {
      await system(async () => {
        for (let index = 0; index < 12; index++)
          await db.prisma.routine.create({
            data: {
              spaceId,
              botId: id("shared"),
              userId,
              name: `tapir check ${index}`,
              prompt: "tapir",
              crons: ["0 9 * * *"],
              timezone: "UTC",
            },
          });
      });
      for (let index = 0; index < 20; index++)
        await say(threads.shared!, text(`tapir note ${index}`));
      const { hits } = await search("tapir");
      expect(hits.filter((hit) => hit.kind === "routine")).toHaveLength(8);
      expect(hits.filter((hit) => hit.kind === "message")).toHaveLength(20);
    });

    it("finds a product card by its title", async () => {
      const card = await say(threads.shared!, {
        kind: "products",
        items: [{ title: "Quokka travel mug", href: "https://shop.example/mug", images: [] }],
      });
      expect(await found("travel mug")).toEqual([card]);
    });

    it("pages through every match once, the words as typed first", async () => {
      const apart = await say(threads.shared!, text("lemur and then a budget"));
      const exact: string[] = [];
      for (let index = 0; index < 45; index++)
        exact.push(await say(threads.shared!, text(`lemur budget ${index}`)));
      const seen: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await search("lemur budget", me, cursor);
        seen.push(...page.hits.map((hit) => hit.messageId!));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      expect(seen).toEqual([...exact.reverse(), apart]);
      // A cursor from one member gives another nothing they could not search themselves.
      const first = await search("zebra", me);
      const replay = await search("zebra", actorFor(otherId), first.nextCursor ?? "0");
      expect(replay.hits.map((hit) => hit.messageId)).not.toContain(seen[0]);
    });
  },
);
