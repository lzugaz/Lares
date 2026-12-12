import { randomBytes } from "node:crypto";
import type { Actor } from "@lares/contracts";
import type { PrismaClient } from "@lares/db";
import { asSystem, createDb, createThreadEvents, editUserProfile, runAsTenant } from "@lares/db";
import { MarkdownMemoryStore } from "@lares/memory";
import { createRouterClient } from "@orpc/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";

// The runtime login applies row-level security as a deployment does; the owner login seeds.
const runtimeUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const enabled =
  process.env.VERIFY_DATABASE && runtimeUrl && migrationUrl && runtimeUrl !== migrationUrl;

describe.skipIf(!enabled)("what bots know about me (API, PostgreSQL)", () => {
  const suffix = randomBytes(4).toString("hex");
  const organizationId = `aboutme-org-${suffix}`;
  const spaceId = `aboutme-space-${suffix}`;
  const otherSpaceId = `aboutme-other-${suffix}`;
  const alice = `aboutme-alice-${suffix}`;
  const bob = `aboutme-bob-${suffix}`;
  const botA = `aboutme-bot-a-${suffix}`;
  const botB = `aboutme-bot-b-${suffix}`;
  const botC = `aboutme-bot-c-${suffix}`;
  let owner: ReturnType<typeof createDb>;
  let app: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let db: PrismaClient;

  const as = (userId: string) =>
    createRouterClient(
      createRouter({
        prisma: db,
        env: {},
        events: createThreadEvents(db),
        memory: new MarkdownMemoryStore(db),
      } as unknown as RouterDeps),
      {
        context: {
          actor: {
            spaceId,
            userId,
            email: `${userId}@lares.test`,
            isDeploymentOwner: false,
          } satisfies Actor,
        },
      },
    );
  const note = (
    botId: string,
    memberUserId: string,
    content: string,
    path = "MEMORY.md",
    space = spaceId,
  ) =>
    system.memberMemoryDocument.create({
      data: { spaceId: space, botId, memberUserId, path, content },
    });
  const texts = async (userId: string) =>
    (await as(userId).aboutMe.read()).bots.flatMap((bot) =>
      bot.documents.flatMap((doc) => doc.entries.map((entry) => entry.text)),
    );

  beforeAll(async () => {
    owner = createDb(migrationUrl!);
    app = createDb(runtimeUrl!, { poolMax: 4 });
    system = asSystem(owner.prisma);
    db = app.prisma;
    const createdAt = new Date();
    await system.organization.create({
      data: { id: organizationId, name: "Team", slug: organizationId, createdAt },
    });
    for (const userId of [alice, bob]) {
      await system.user.create({
        data: { id: userId, name: userId, email: `${userId}@lares.test`, emailVerified: true },
      });
      await system.member.create({
        data: { id: `${userId}-member`, organizationId, userId, role: "member", createdAt },
      });
    }
    for (const id of [spaceId, otherSpaceId]) {
      await system.space.create({ data: { id, organizationId, name: id } });
      for (const userId of id === spaceId ? [alice, bob] : [alice]) {
        await system.spaceMember.create({
          data: { id: `${userId}-${id}`, spaceId: id, organizationId, userId, createdAt },
        });
      }
    }
    for (const [id, space] of [
      [botA, spaceId],
      [botB, spaceId],
      [botC, otherSpaceId],
    ] as const)
      await system.bot.create({
        data: {
          id,
          spaceId: space,
          userId: alice,
          name: id,
          color: "#000",
          conversationMode: "private",
        },
      });
  });

  afterAll(async () => {
    if (!owner) return;
    await system.space.deleteMany({ where: { id: { in: [spaceId, otherSpaceId] } } });
    await system.user.deleteMany({ where: { id: { in: [alice, bob] } } });
    await system.organization.deleteMany({ where: { id: organizationId } });
    await owner.prisma.$disconnect();
    await owner.pool.end();
    await app.prisma.$disconnect();
    await app.pool.end();
  });

  it("lists only the signed-in person's private memory, across their Spaces and grouped by bot", async () => {
    await note(botA, alice, "Alice likes tea\nAlice has a dog");
    await note(botB, alice, "Alice works nights");
    await note(botC, alice, "Alice lives in Oslo", "MEMORY.md", otherSpaceId);
    await note(botA, bob, "Bob is vegetarian");
    // The bot's own notes and the Space's shared notes are not about one person.
    await system.memoryDocument.create({
      data: {
        spaceId,
        userId: alice,
        botId: botA,
        scope: "bot",
        path: "MEMORY.md",
        content: "bot rule",
      },
    });
    await system.memoryDocument.create({
      data: { spaceId, userId: alice, scope: "user", path: "MEMORY.md", content: "team rule" },
    });

    const mine = await as(alice).aboutMe.read();
    expect(mine.bots.map((bot) => bot.botId).sort()).toEqual([botA, botB, botC].sort());
    expect(mine.bots[0]?.spaceId).toBe(spaceId);
    expect(await texts(alice)).toEqual(
      expect.arrayContaining([
        "Alice likes tea",
        "Alice has a dog",
        "Alice works nights",
        "Alice lives in Oslo",
      ]),
    );
    const everything = JSON.stringify(mine);
    for (const hidden of ["Bob is vegetarian", "bot rule", "team rule"])
      expect(everything).not.toContain(hidden);
    expect(await texts(bob)).toEqual(["Bob is vegetarian"]);
  });

  it("edits and deletes only entries the person owns", async () => {
    const aliceDoc = (await as(alice).aboutMe.read()).bots.find((bot) => bot.botId === botA)!
      .documents[0]!;
    const bobDoc = (await as(bob).aboutMe.read()).bots[0]!.documents[0]!;

    // Another member's document id is not found, whatever the caller sends.
    await expect(
      as(alice).aboutMe.edit({
        documentId: bobDoc.id,
        revision: bobDoc.revision,
        line: 0,
        content: "Bob eats meat",
      }),
    ).rejects.toThrow();
    await expect(
      as(alice).aboutMe.edit({
        documentId: bobDoc.id,
        revision: bobDoc.revision,
        line: 0,
        content: null,
      }),
    ).rejects.toThrow();
    expect(await texts(bob)).toEqual(["Bob is vegetarian"]);

    await as(alice).aboutMe.edit({
      documentId: aliceDoc.id,
      revision: aliceDoc.revision,
      line: 0,
      content: "Alice likes coffee",
    });
    expect(await texts(alice)).toContain("Alice likes coffee");
    expect(await texts(alice)).not.toContain("Alice likes tea");
    // A stale revision is refused rather than overwriting a newer save.
    await expect(
      as(alice).aboutMe.edit({
        documentId: aliceDoc.id,
        revision: aliceDoc.revision,
        line: 1,
        content: null,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    const fresh = (await as(alice).aboutMe.read()).bots.find((bot) => bot.botId === botA)!
      .documents[0]!;
    await as(alice).aboutMe.edit({
      documentId: fresh.id,
      revision: fresh.revision,
      line: 1,
      content: null,
    });
    expect(await texts(alice)).not.toContain("Alice has a dog");
  });

  it("keeps each person's shared profile to themselves", async () => {
    await editUserProfile(db, { spaceId, userId: alice }, () => "Goes by Al\nLives in Oslo");
    await editUserProfile(db, { spaceId, userId: bob }, () => "Allergic to nuts");
    const mine = await as(alice).aboutMe.read();
    expect(mine.profile.entries.map((entry) => entry.text)).toEqual([
      "Goes by Al",
      "Lives in Oslo",
    ]);
    expect((await as(bob).aboutMe.read()).profile.entries.map((entry) => entry.text)).toEqual([
      "Allergic to nuts",
    ]);

    await as(alice).aboutMe.edit({
      revision: mine.profile.revision,
      line: 1,
      content: "Lives in Denver",
    });
    expect((await as(alice).aboutMe.read()).profile.entries.at(-1)?.text).toBe("Lives in Denver");
    expect((await as(bob).aboutMe.read()).profile.entries).toHaveLength(1);
    // The row-level policy alone also keeps one person's profile from another's context.
    const seenAsBob = await runAsTenant({ spaceId, userId: bob }, () =>
      db.userProfile.findMany({ where: { userId: alice } }),
    );
    expect(seenAsBob).toEqual([]);
  });

  it("forgets everything about the person and nobody else", async () => {
    await system.user.update({ where: { id: alice }, data: { location: "Denver" } });
    await as(alice).aboutMe.forgetAll();
    const mine = await as(alice).aboutMe.read();
    expect(mine).toMatchObject({ location: null, bots: [], profile: { entries: [] } });
    expect(await system.memberMemoryDocument.count({ where: { memberUserId: alice } })).toBe(0);
    expect(await texts(bob)).toEqual(["Bob is vegetarian"]);
    expect((await as(bob).aboutMe.read()).profile.entries).toHaveLength(1);
  });
});
