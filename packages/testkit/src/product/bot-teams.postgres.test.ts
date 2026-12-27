import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ComposioConnector, FakeComposioClient } from "@lares/adapters";
import type { Bot, BotTeamListing, BotTeamPreview, Group, MessageBlock } from "@lares/contracts";
import { BOT_TEMPLATE_CHANGED } from "@lares/contracts";
import type { PrismaClient } from "@lares/db";
import { countUnreadInboxChats, createDb } from "@lares/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sessionCookieHeader } from "../index.js";
import { asSystem } from "../system-db.js";

type App = { request: (input: string, init?: RequestInit) => Response | Promise<Response> };
type Installed = { groupId: string; created: boolean };
type List = { teams: BotTeamListing[]; unavailable: boolean };

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeIntegration = hasDb ? describe : describe.skip;

const folder = path.resolve(import.meta.dirname, "../../../../site/public/marketplace");

describeIntegration("bot teams", () => {
  let app: App;
  let db: PrismaClient;
  let stop: () => Promise<void>;
  let online = true;
  let edited = false;
  let badSchedule = false;
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let dataDir = "";
  const website: typeof fetch = async (input) => {
    if (!online) throw new TypeError("fetch failed");
    let body = readFileSync(path.join(folder, path.basename(String(input))), "utf8");
    if (edited) body = body.replace("First: ", "Now: ");
    // Argus's second bot gets a schedule the server refuses, after the first is written.
    if (badSchedule) {
      const team = JSON.parse(body);
      team.members[1].routines = [{ name: "Never", prompt: "Hi", crons: ["99 * * * *"] }];
      body = JSON.stringify(team);
    }
    return new Response(body, { headers: { "content-type": "application/json" } });
  };

  beforeAll(async () => {
    dataDir = mkdtempSync(path.join(tmpdir(), "lares-bot-teams-"));
    const { createApp } = await import("@lares/api/app");
    const handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      composio: new ComposioConnector({ client: new FakeComposioClient() }),
      marketplaceFetch: website,
    });
    app = handles.app;
    db = asSystem(handles.prisma);
    stop = handles.stop;
  });

  afterAll(async () => {
    try {
      await stop?.();
    } finally {
      if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("installs the bots, skills, paused routines and group chat, once", async () => {
    const cookie = await signup(app, `team-${stamp}@lares.test`);
    const owner = await ownerOf(cookie);
    const { team, digest, groupId } = await get(cookie, "fama");
    expect(groupId).toBeNull();
    // Looking inside adds nothing.
    expect(await db.bot.count({ where: owner })).toBe(0);

    const request = { teamId: team.id, version: team.version, digest };
    // Two at once, as with a double click: one team.
    const [first, second] = await Promise.all([
      rpc<Installed>(app, cookie, "botTeams/install", request),
      rpc<Installed>(app, cookie, "botTeams/install", request),
    ]);
    expect([first.created, second.created].sort()).toEqual([false, true]);
    expect(second.groupId).toBe(first.groupId);
    const again = await rpc<Installed>(app, cookie, "botTeams/install", request);
    expect(again).toEqual({ groupId: first.groupId, created: false });

    const [group] = await rpc<Group[]>(app, cookie, "groups/list");
    expect([group!.name, group!.members.map((member) => member.name)]).toEqual([
      "Marketing team",
      ["Fama", "Writer", "Analyst"],
    ]);
    const bots = await db.bot.findMany({ where: owner, orderBy: { position: "asc" } });
    expect(bots.map((bot) => [bot.name, bot.instructions])).toEqual(
      team.members.map((member) => [member.name, member.instructions]),
    );
    const skills = await db.agentSkill.findMany({ where: owner });
    expect(skills.map((skill) => skill.name).sort()).toEqual(
      team.members.flatMap((member) => member.skills.map((skill) => skill.name)).sort(),
    );
    const routines = await db.routine.findMany({
      where: { botId: { in: bots.map((bot) => bot.id) } },
    });
    expect(routines).toHaveLength(2);
    expect(routines.every((routine) => !routine.active)).toBe(true);

    const blocks = await chat(first.groupId);
    expect(blocks[0]).toEqual({ kind: "text", text: team.welcome });
    expect(blocks.slice(1).map((block) => block.kind)).toEqual(["app_connect", "app_connect"]);
    // Nothing runs for the person before they write.
    expect(await db.run.count({ where: { userId: owner.userId } })).toBe(0);

    // The group alone has a row; every member is still listed for mentions, pickers and search.
    const rows = () => rpc<Bot[]>(app, cookie, "bots/list");
    const listedUnder = async () => (await rows()).map((bot) => bot.listedUnderGroupId);
    expect(await listedUnder()).toEqual([first.groupId, first.groupId, first.groupId]);
    const unread = () => countUnreadInboxChats(db, owner);
    await db.threadRead.updateMany({ where: { userId: owner.userId }, data: { unread: true } });
    // Only the group counts, though each member's chat holds an unread setup checklist.
    expect(await unread()).toBe(1);

    // A message that names nobody goes to the lead alone; a named member still answers.
    await rpc(app, cookie, "threads/send", { groupId: first.groupId, text: "A coffee cart" });
    await rpc(app, cookie, "threads/send", { groupId: first.groupId, text: "@Analyst hello" });
    const runs = await db.run.findMany({
      where: { userId: owner.userId, trigger: "user" },
      select: { botId: true },
      orderBy: { createdAt: "asc" },
    });
    expect(runs.map((run) => run.botId)).toEqual([bots[0]!.id, bots[2]!.id]);

    const listed = await rpc<List>(app, cookie, "botTeams/list");
    expect(listed.teams.find((item) => item.id === "fama")?.groupId).toBe(first.groupId);

    // Group work leaves members without a row; a message of their own gives one.
    expect(await listedUnder()).toEqual([first.groupId, first.groupId, first.groupId]);
    await rpc(app, cookie, "threads/send", { botId: bots[1]!.id, text: "Just you" });
    expect(await listedUnder()).toEqual([first.groupId, null, first.groupId]);
    // A deleted group gives the rest back.
    await rpc(app, cookie, "groups/remove", { groupId: first.groupId });
    expect(await listedUnder()).toEqual([null, null, null]);
  });

  it("removes a team by archiving it, and installs it again from the same skills", async () => {
    const cookie = await signup(app, `remove-${stamp}@lares.test`);
    const owner = await ownerOf(cookie);
    const { team, digest } = await get(cookie, "vulcan");
    const request = { teamId: team.id, version: team.version, digest };
    const first = await rpc<Installed>(app, cookie, "botTeams/install", request);
    const skills = await db.agentSkill.count({ where: owner });

    await rpc(app, cookie, "botTeams/remove", { teamId: team.id });
    expect(await rpc<Group[]>(app, cookie, "groups/list")).toEqual([]);
    // Archived, never deleted: the chat and the bots can be restored.
    expect(await db.bot.count({ where: { ...owner, archivedAt: { not: null } } })).toBe(3);
    expect(await db.chatGroup.count({ where: owner })).toBe(1);
    expect((await get(cookie, "vulcan")).groupId).toBeNull();

    const second = await rpc<Installed>(app, cookie, "botTeams/install", request);
    expect(second.created).toBe(true);
    expect(second.groupId).not.toBe(first.groupId);
    expect(await db.agentSkill.count({ where: owner })).toBe(skills);

    // Restoring the old chat from the archive brings its bots back too.
    await rpc(app, cookie, "groups/restore", { groupId: first.groupId });
    expect(await rpc<Group[]>(app, cookie, "groups/list")).toHaveLength(2);
  });

  it("installs only what was shown, and nothing when the website can't be reached", async () => {
    const cookie = await signup(app, `guard-${stamp}@lares.test`);
    const owner = await ownerOf(cookie);
    const { team, digest } = await get(cookie, "vesta");
    const request = { teamId: team.id, version: team.version, digest };

    const older = await call(cookie, "botTeams/install", { ...request, version: 999 });
    expect(older.data).toMatchObject({ reason: BOT_TEMPLATE_CHANGED });
    // The same version with other content is refused too.
    edited = true;
    const changed = await call(cookie, "botTeams/install", request);
    edited = false;
    expect(changed.data).toMatchObject({ reason: BOT_TEMPLATE_CHANGED });

    online = false;
    expect(await rpc<List>(app, cookie, "botTeams/list")).toEqual({
      teams: [],
      unavailable: true,
    });
    expect((await call(cookie, "botTeams/install", request)).status).toBe(503);
    online = true;
    expect(await db.bot.count({ where: owner })).toBe(0);
  });

  it("leaves nothing behind when the install fails part way", async () => {
    const cookie = await signup(app, `rollback-${stamp}@lares.test`);
    const owner = await ownerOf(cookie);
    badSchedule = true;
    try {
      const { team, digest } = await get(cookie, "argus");
      const failed = await call(cookie, "botTeams/install", {
        teamId: team.id,
        version: team.version,
        digest,
      });
      expect(failed.status).toBeGreaterThanOrEqual(400);
    } finally {
      badSchedule = false;
    }
    expect(await db.bot.count({ where: owner })).toBe(0);
    expect(await db.agentSkill.count({ where: owner })).toBe(0);
    expect(await db.agentImport.count({ where: owner })).toBe(0);
    expect(await db.chatGroup.count({ where: owner })).toBe(0);
  });

  const get = (cookie: string, teamId: string) =>
    rpc<BotTeamPreview>(app, cookie, "botTeams/get", { teamId });

  async function call(cookie: string, procedure: string, input?: unknown) {
    const response = await app.request(`/rpc/${procedure}`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ json: input }),
    });
    const body = (await response.json()) as { json: { data?: unknown } };
    return { status: response.status, data: body.json.data };
  }

  async function chat(groupId: string): Promise<MessageBlock[]> {
    const messages = await db.message.findMany({
      where: { thread: { groupId } },
      orderBy: { seq: "asc" },
    });
    return messages.flatMap((message) => message.blocks as MessageBlock[]);
  }

  async function ownerOf(cookie: string) {
    const me = await rpc<{ userId: string; spaceId: string }>(app, cookie, "me");
    return { userId: me.userId, spaceId: me.spaceId };
  }
});

async function signup(app: App, email: string) {
  const response = await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:5173" },
    body: JSON.stringify({ email, password: "password12", name: "Team Test" }),
  });
  expect(response.status).toBe(200);
  return sessionCookieHeader(response);
}

async function rpc<T>(app: App, cookie: string, procedure: string, input?: unknown): Promise<T> {
  const response = await app.request(`/rpc/${procedure}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ json: input }),
  });
  const body = await response.text();
  expect(response.status, body).toBe(200);
  return (JSON.parse(body) as { json: T }).json;
}
