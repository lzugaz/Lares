import { randomBytes } from "node:crypto";
import type { Actor } from "@lares/contracts";
import { ASSISTANT_AVATAR, FIRST_BOT_SPAWN_KEY } from "@lares/contracts";
import type { PrismaClient } from "@lares/db";
import { asSystem, createDb, createRepos, createThreadEvents, runAsSystem } from "@lares/db";
import { createRouterClient } from "@orpc/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";
import { accountAssistantSweep } from "./assistant-backfill.js";
import { ensureFirstBot } from "./first-bot.js";
import { FIRST_BOT_PROFILE, LEGACY_ASSISTANT_NAME } from "./first-bot.prompt.js";

// The runtime login applies row-level security as a deployment does; the owner login seeds.
const runtimeUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const enabled =
  process.env.VERIFY_DATABASE && runtimeUrl && migrationUrl && runtimeUrl !== migrationUrl;

describe.skipIf(!enabled)("one personal assistant per account (PostgreSQL)", () => {
  const suffix = randomBytes(4).toString("hex");
  const users: string[] = [];
  let owner: ReturnType<typeof createDb>;
  let app: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let db: PrismaClient;

  beforeAll(() => {
    owner = createDb(migrationUrl!);
    app = createDb(runtimeUrl!, { poolMax: 6 });
    system = asSystem(owner.prisma);
    db = app.prisma;
  });

  afterAll(async () => {
    if (!owner) return;
    await system.space.deleteMany({ where: { id: { in: users.map((id) => `${id}-space`) } } });
    await system.organization.deleteMany({ where: { id: { in: users.map((id) => `${id}-org`) } } });
    await system.user.deleteMany({ where: { id: { in: users } } });
    await owner.prisma.$disconnect();
    await owner.pool.end();
    await app.prisma.$disconnect();
    await app.pool.end();
  });

  async function account(label: string): Promise<Actor> {
    const userId = `assistant-${label}-${suffix}`;
    const spaceId = `${userId}-space`;
    const organizationId = `${userId}-org`;
    const createdAt = new Date();
    const email = `${userId}@lares.test`;
    users.push(userId);
    await system.user.create({ data: { id: userId, name: label, email, emailVerified: true } });
    await system.organization.create({
      data: { id: organizationId, name: label, slug: organizationId, createdAt },
    });
    await system.member.create({
      data: { id: `${userId}-member`, organizationId, userId, role: "owner", createdAt },
    });
    await system.space.create({
      data: {
        id: spaceId,
        organizationId,
        name: "Personal",
        isDefault: true,
        createdByUserId: userId,
      },
    });
    await system.spaceMember.upsert({
      where: { spaceId_userId: { spaceId, userId } },
      create: { id: `${userId}-sm`, spaceId, organizationId, userId, role: "owner", createdAt },
      update: {},
    });
    return { userId, spaceId, email, isDeploymentOwner: false };
  }

  const makeBot = (actor: Actor, name: string, spawnKey?: string) =>
    runAsSystem("test fixture", () =>
      createRepos(db).createBot(actor, {
        name,
        description: "",
        instructions: "",
        notifyOnFinish: true,
        spawnKey,
      }),
    );
  const sweep = () =>
    runAsSystem("test sweep", () =>
      accountAssistantSweep({ prisma: db, createBot: createRepos(db).createBot })(),
    );
  const firstLoad = (actor: Actor) =>
    runAsSystem("test first load", () =>
      ensureFirstBot(
        {
          prisma: db,
          createBot: createRepos(db).createBot,
          introduce: async () => undefined,
          promptFocus: async () => undefined,
        },
        actor,
      ),
    );
  const client = (actor: Actor) =>
    createRouterClient(
      createRouter({
        prisma: db,
        env: {},
        events: createThreadEvents(db),
        jobs: { enqueue: async () => undefined },
        connectors: { managedProviders: () => [] },
      } as unknown as RouterDeps),
      { context: { actor } },
    );
  const botsOf = (actor: Actor) =>
    system.bot.findMany({ where: { userId: actor.userId }, orderBy: { createdAt: "asc" } });
  const assistantOf = async (actor: Actor) =>
    (await system.accountAssistant.findUnique({ where: { userId: actor.userId } }))?.botId;

  it("backfills an existing account once, under concurrent starts, and starts nothing", async () => {
    const actor = await account("existing");
    // A 0.1.5 first bot: the same key, but a blank Chief.
    const chief = await makeBot(actor, "Chief", FIRST_BOT_SPAWN_KEY);
    const before = await system.bot.findUniqueOrThrow({ where: { id: chief.id } });

    await Promise.all([sweep(), sweep(), sweep()]);
    await sweep();

    const bots = await botsOf(actor);
    expect(bots).toHaveLength(2);
    expect(bots[0]).toEqual(before);
    expect(bots[1]).toMatchObject({
      name: FIRST_BOT_PROFILE.name,
      instructions: FIRST_BOT_PROFILE.instructions,
      color: ASSISTANT_AVATAR,
    });
    expect(await assistantOf(actor)).toBe(bots[1]!.id);
    const where = { userId: actor.userId };
    expect(await system.run.count({ where })).toBe(0);
    expect(await system.routine.count({ where })).toBe(0);
    expect(await system.message.count({ where: { thread: { botId: bots[1]!.id } } })).toBe(0);
  });

  it("leaves an account with nothing in sight to its first load, which makes one", async () => {
    const actor = await account("new");
    await sweep();
    expect(await botsOf(actor)).toHaveLength(0);

    const [first, second] = await Promise.all([firstLoad(actor), firstLoad(actor)]);
    await sweep();

    expect(second).toEqual(first);
    expect(await botsOf(actor)).toHaveLength(1);
    expect(await assistantOf(actor)).toBe(first.botId);
  });

  it("marks the Assistant an account started with, even renamed", async () => {
    const actor = await account("renamed");
    const bot = await runAsSystem("test fixture", () =>
      createRepos(db).createBot(actor, {
        ...FIRST_BOT_PROFILE,
        name: LEGACY_ASSISTANT_NAME,
        notifyOnFinish: true,
        spawnKey: FIRST_BOT_SPAWN_KEY,
      }),
    );
    await system.bot.update({
      where: { id: bot.id },
      data: { name: "Jeeves", description: "", instructions: "Be brief." },
    });

    await sweep();

    expect(await botsOf(actor)).toHaveLength(1);
    expect(await assistantOf(actor)).toBe(bot.id);
    expect((await botsOf(actor))[0]!.color).toBe(ASSISTANT_AVATAR);
  });

  it("makes an uploaded-picture Assistant the assistant without touching the picture", async () => {
    const actor = await account("picture");
    const picture = "data:image/png;base64,AAAA";
    const bot = await runAsSystem("test fixture", () =>
      createRepos(db).createBot(actor, {
        ...FIRST_BOT_PROFILE,
        notifyOnFinish: true,
        spawnKey: FIRST_BOT_SPAWN_KEY,
      }),
    );
    await system.bot.update({ where: { id: bot.id }, data: { color: picture } });

    await sweep();
    await sweep();

    const bots = await botsOf(actor);
    expect(bots).toHaveLength(1);
    expect(bots[0]).toMatchObject({ id: bot.id, color: picture });
    expect(await assistantOf(actor)).toBe(bot.id);
  });

  it("does not give the role to an archived Assistant, which would leave none in sight", async () => {
    const actor = await account("archived");
    const old = await makeBot(actor, "Assistant", FIRST_BOT_SPAWN_KEY);
    const archived = await system.bot.update({
      where: { id: old.id },
      data: { archivedAt: new Date() },
    });

    await sweep();

    const bots = await botsOf(actor);
    expect(bots).toHaveLength(2);
    expect(bots[0]).toEqual(archived);
    expect(bots[1]).toMatchObject({ color: ASSISTANT_AVATAR, archivedAt: null });
    expect(await assistantOf(actor)).toBe(bots[1]!.id);
  });

  it("keeps its character to itself and unchanged", async () => {
    const actor = await account("look");
    const other = await makeBot(actor, "Scout");
    await sweep();
    const assistantId = (await assistantOf(actor))!;
    const api = client(actor);

    await expect(api.bots.update({ botId: assistantId, color: "#000000" })).rejects.toThrow(
      "look can't be changed",
    );
    await expect(api.bots.update({ botId: other.id, color: ASSISTANT_AVATAR })).rejects.toThrow(
      "belongs to the personal assistant",
    );
    await api.bots.update({ botId: assistantId, name: "Jeeves", color: ASSISTANT_AVATAR });
    const imported = await api.bots.create({ name: "Copy", color: ASSISTANT_AVATAR });

    expect(imported.color).not.toBe(ASSISTANT_AVATAR);
    const colors = Object.fromEntries((await botsOf(actor)).map((bot) => [bot.id, bot.color]));
    expect(colors[assistantId]).toBe(ASSISTANT_AVATAR);
    expect(colors[other.id]).not.toBe(ASSISTANT_AVATAR);
  });

  it("gives the role to the person's own Assistant instead of making a second one", async () => {
    const actor = await account("own");
    await makeBot(actor, "Scout");
    const own = await makeBot(actor, "Assistant");

    await sweep();

    const names = (await botsOf(actor)).map((bot) => bot.name);
    expect(names.toSorted()).toEqual(["Scout", "Wick"]);
    expect(await assistantOf(actor)).toBe(own.id);
  });

  // What 0.1.6 left behind after deleting the Assistant it started with, renamed or not.
  it.each([
    { label: "as-made", name: "Assistant", memoriesPreserved: false },
    { label: "renamed-kept-memory", name: "Jeeves", memoriesPreserved: true },
  ])("does not bring back a starter deleted before the upgrade ($label)", async (deleted) => {
    const actor = await account(deleted.label);
    await makeBot(actor, "Scout");
    const starter = await makeBot(actor, "Assistant", FIRST_BOT_SPAWN_KEY);
    if (deleted.memoriesPreserved) {
      await system.memoryDocument.updateMany({
        where: { botId: starter.id },
        data: {
          botId: null,
          scope: "user",
          path: `Archived bots/${deleted.name} (${starter.id})/MEMORY.md`,
        },
      });
    }
    await system.botDeletion.create({
      data: {
        id: starter.id,
        spaceId: actor.spaceId,
        name: deleted.name,
        deletedByUserId: actor.userId,
        memoriesPreserved: deleted.memoriesPreserved,
      },
    });
    await system.bot.delete({ where: { id: starter.id } });

    await sweep();

    expect((await botsOf(actor)).map((bot) => bot.name)).toEqual(["Scout"]);
  });

  it("does not make another after the assistant is deleted", async () => {
    const actor = await account("deleted");
    const { botId } = await firstLoad(actor);
    await system.bot.delete({ where: { id: botId! } });

    await sweep();
    await expect(firstLoad(actor)).resolves.toEqual({ botId: null });

    expect(await botsOf(actor)).toHaveLength(0);
  });

  it("lists the assistant first, and a duplicate or template copy is not one", async () => {
    const actor = await account("listed");
    await makeBot(actor, "Scout");
    await sweep();
    const api = client(actor);
    const assistantId = (await assistantOf(actor))!;

    await api.bots.duplicate({ botId: assistantId });
    const [template] = await api.bots.templates();
    await api.bots.createFromTemplate({ templateId: template!.id, version: template!.version });
    await sweep();

    const listed = await api.bots.list();
    expect(listed.map((bot) => bot.isAssistant)).toEqual([true, false, false, false]);
    expect(listed[0]!.id).toBe(assistantId);
    // A reorder is checked against the order that was shown.
    const ids = listed.map((bot) => bot.id);
    await api.bots.reorder({ botIds: ids, expectedBotIds: ids });
    expect(await system.accountAssistant.count({ where: { userId: actor.userId } })).toBe(1);
  });
});
