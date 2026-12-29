import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { NotificationMessage } from "@lares/adapter-kit";
import {
  ComposioConnector,
  createStrategicInitiativeReconciler,
  FakeComposioClient,
} from "@lares/adapters";
import { runAsSystem } from "@lares/db";
import { describe, expect, it } from "vitest";
import { discardBotIntroRun } from "../discard-bot-intro.js";
import { sessionCookieHeader } from "../index.js";
import { startModelEmulator } from "../model-emulator.js";
import { asSystem } from "../system-db.js";

const databaseAvailable = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const origin = "http://127.0.0.1:5173";
const HOUR_MS = 60 * 60 * 1000;
const IDEA = "Your library books are due Friday. Want the opening hours?";
const GROUP_IDEA = "The frost is due tonight, so the pots may want bringing in.";

describe.skipIf(!databaseAvailable)("an unasked message", () => {
  it("is queued by the sweep, posted, marked unread and announced", async () => {
    const fixtureKey = "offline-unasked-key";
    const model = await startModelEmulator({
      apiKey: fixtureKey,
      steps: [
        { expect: () => undefined, response: { type: "text", text: "Noted." } },
        {
          expect: (request) => expect(JSON.stringify(request.messages)).toContain("NO_RESPONSE"),
          response: { type: "text", text: IDEA },
        },
        {
          expect: (request) => expect(JSON.stringify(request.messages)).toContain("group chat"),
          response: { type: "text", text: GROUP_IDEA },
        },
      ],
    });
    const pushes: NotificationMessage[] = [];
    const dataDir = await mkdtemp(path.join(tmpdir(), "lares-unasked-"));
    let stop: (() => Promise<void>) | undefined;
    try {
      const { createApp } = await import("@lares/api/app");
      const handles = await createApp({
        databaseUrl: process.env.DATABASE_URL!,
        realtimeDatabaseUrl: process.env.DATABASE_URL!,
        authUrl: origin,
        webOrigin: origin,
        dataDir,
        sandboxProvider: "fake",
        agentRuntime: "pi",
        wakeupDriver: "memory",
        signupsEnabled: "true",
        composio: new ComposioConnector({ client: new FakeComposioClient() }),
        encryptionKey: "offline-unasked-fixture-encryption-key",
        notifications: {
          send: async (message: NotificationMessage) => void pushes.push(message),
        } as never,
      });
      stop = handles.stop;
      const db = asSystem(handles.prisma);
      const signup = await handles.app.request("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin },
        body: JSON.stringify({
          email: `unasked-${randomUUID()}@lares.test`,
          password: "password12",
          name: "Unasked fixture",
        }),
      });
      const cookie = sessionCookieHeader(signup);
      const rpc = async <T>(procedure: string, input: unknown = {}): Promise<T> => {
        const response = await handles.app.request(`/rpc/${procedure}`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie, origin },
          body: JSON.stringify({ json: input }),
        });
        const body = (await response.json()) as { json?: T };
        expect(response.status, `${procedure} ${JSON.stringify(body)}`).toBeLessThan(400);
        return body.json as T;
      };
      await rpc("models/connect", {
        provider: model.model.provider,
        modelId: model.model.id,
        baseUrl: model.baseUrl,
        apiKey: fixtureKey,
        contextWindow: 160_000,
        maxTokens: 4096,
      });
      await rpc("onboarding/firstBot");
      const assistant = await db.accountAssistant.findFirstOrThrow({
        orderBy: { botId: "desc" },
        where: { user: { name: "Unasked fixture" } },
      });
      const botId = assistant.botId;
      await discardBotIntroRun(handles, cookie, botId);
      await rpc("bots/update", {
        botId,
        modelProvider: model.model.provider,
        modelId: model.model.id,
      });
      const sent = await rpc<{ runId: string }>("threads/send", {
        botId,
        text: "I borrowed two library books last week.",
      });
      const completed = (id: string) =>
        expect
          .poll(async () => (await db.run.findUniqueOrThrow({ where: { id } })).status, {
            timeout: 20_000,
          })
          .toBe("completed");
      await completed(sent.runId);

      // A week-old account, last written to five hours before its person's noon.
      const offset = new Date().getUTCHours() - 12;
      const timezone = `Etc/GMT${offset < 0 ? offset : `+${offset}`}`;
      await db.user.update({ where: { id: assistant.userId }, data: { timezone } });
      await db.bot.update({
        where: { id: botId },
        data: { createdAt: new Date(Date.now() - 7 * 24 * HOUR_MS) },
      });
      await db.run.updateMany({
        where: { botId },
        data: { createdAt: new Date(Date.now() - 5 * HOUR_MS) },
      });
      pushes.length = 0;

      const sweep = createStrategicInitiativeReconciler({
        prisma: handles.prisma,
        jobs: handles.jobs,
        billingEnabled: false,
      });
      // The worker and the API start their reconcilers across tenants.
      await runAsSystem("test sweep", sweep);

      const unasked = () =>
        db.run.findFirst({
          where: { botId, clientNonce: { startsWith: "strategic-initiative:" } },
        });
      await expect.poll(unasked, { timeout: 20_000 }).not.toBeNull();
      const run = (await unasked())!;
      await completed(run.id);
      const message = await db.message.findFirstOrThrow({ where: { runId: run.id, role: "bot" } });
      expect(JSON.stringify(message.blocks)).toContain("library books");
      const listed = await rpc<{ id: string; unread?: boolean }[]>("bots/list");
      expect(listed.find((bot) => bot.id === botId)?.unread).toBe(true);
      await expect
        .poll(() => pushes.filter((push) => push.runId === run.id))
        .toMatchObject([{ kind: "completion", title: "Wick", botId, body: IDEA }]);

      // A group of the person's bots: its voice writes there under the same limits.
      const second = await rpc<{ id: string }>("bots/create", {
        name: "Gardener",
        title: "",
        description: "",
        instructions: "Look after the garden.",
        notifyOnFinish: true,
      });
      await discardBotIntroRun(handles, cookie, second.id);
      await db.bot.update({
        where: { id: second.id },
        data: { createdAt: new Date(Date.now() - 30 * 24 * HOUR_MS) },
      });
      const group = await rpc<{ id: string }>("groups/create", {
        name: "Home",
        botIds: [botId, second.id],
      });
      const thread = await db.thread.findUniqueOrThrow({ where: { groupId: group.id } });
      const task = await db.task.create({
        data: {
          spaceId: thread.spaceId,
          userId: assistant.userId,
          botId,
          threadId: thread.id,
          prompt: "Our pots are outside.",
          status: "completed",
        },
      });
      await db.run.create({
        data: {
          spaceId: thread.spaceId,
          userId: assistant.userId,
          botId,
          threadId: thread.id,
          taskId: task.id,
          status: "completed",
          trigger: "user",
          createdAt: new Date(Date.now() - 5 * HOUR_MS),
        },
      });
      await db.run.update({
        where: { id: run.id },
        data: { createdAt: new Date(Date.now() - 4 * HOUR_MS) },
      });
      await runAsSystem(
        "test sweep",
        createStrategicInitiativeReconciler({
          prisma: handles.prisma,
          jobs: handles.jobs,
          billingEnabled: false,
        }),
      );
      const inGroup = () => db.message.findFirst({ where: { threadId: thread.id, role: "bot" } });
      await expect.poll(inGroup, { timeout: 20_000 }).not.toBeNull();
      expect(JSON.stringify((await inGroup())!.blocks)).toContain("frost");
      model.assertComplete();
    } finally {
      await stop?.();
      await model.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  }, 90_000);
});
