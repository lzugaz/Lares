import { randomUUID } from "node:crypto";
import type { MeetingProvider } from "@lares/adapter-kit";
import { createDb, createThreadEvents, runAsSystem, runAsTenant } from "@lares/db";
import { describe, expect, it, vi } from "vitest";
import { GraphileJobPublisher } from "../runs/wakeups/wakeup.js";
import { ScriptedAgentRuntime } from "../runtime/scripted-runtime.js";
import { createMeetingNotes } from "./meeting-notes.js";
import { MeetingService } from "./meeting-service.js";

const databaseUrl = process.env.VERIFY_DATABASE === "1" ? process.env.DATABASE_URL : undefined;

/** A bot's own browser as the service sees it: nothing calls back, so it is asked. */
function localProvider() {
  let answer: { status: "joined" | "failed"; error?: "signin" } = { status: "joined" };
  const provider = {
    describe: () => ({
      id: "browser",
      contractVersion: "1",
      adapterVersion: "1",
      capabilities: { local: true, platforms: ["google_meet"] as const },
    }),
    join: vi.fn(async ({ sessionId }: { sessionId: string }) => ({
      externalId: `computer1:${sessionId}`,
      status: "joining" as const,
      occurredAt: new Date(),
    })),
    get: vi.fn(async (externalId: string) => ({
      externalId,
      occurredAt: new Date(),
      ...answer,
    })),
    leave: vi.fn(async () => undefined),
    unavailable: vi.fn(async () => undefined),
  };
  return {
    provider: provider as unknown as MeetingProvider,
    spies: provider,
    answer: (next: typeof answer) => {
      answer = next;
    },
  };
}

describe.skipIf(!databaseUrl)("meetings joined from a bot's computer in PostgreSQL", () => {
  it("takes one meeting per bot, keeps looking, and says in chat why it gave up", async () => {
    const { prisma, pool } = createDb(databaseUrl!);
    const jobs = new GraphileJobPublisher(pool);
    const events = createThreadEvents(prisma);
    const local = localProvider();
    const service = new MeetingService({ prisma, jobs, provider: local.provider, events });
    service.useNotes(
      createMeetingNotes({
        prisma,
        events,
        runtime: new ScriptedAgentRuntime(),
        resolveModel: async () => ({ provider: "scripted", id: "scripted" }),
      }),
    );
    const organizationId = randomUUID();
    const userId = randomUUID();
    const spaceId = randomUUID();
    const botId = randomUUID();
    const email = `${userId}@meeting.example.test`;
    const actor = { userId, spaceId, email, isDeploymentOwner: false };
    try {
      await runAsSystem("seed local meeting fixture", async () => {
        const now = new Date();
        await prisma.user.create({ data: { id: userId, email, name: "Fixture" } });
        await prisma.organization.create({
          data: { id: organizationId, name: "Fixture", slug: organizationId, createdAt: now },
        });
        await prisma.space.create({ data: { id: spaceId, organizationId, name: "Fixture" } });
        const membership = { id: randomUUID(), organizationId, userId, createdAt: now };
        await prisma.member.create({ data: { ...membership, role: "owner" } });
        await prisma.spaceMember.create({
          data: { ...membership, id: randomUUID(), spaceId, role: "owner" },
        });
        await prisma.bot.create({
          data: { id: botId, userId, spaceId, color: "ink", name: "Atlas" },
        });
        await prisma.thread.create({ data: { botId, spaceId, userId } });
      });
      await runAsTenant(actor, async () => {
        await service.join(actor, botId, "https://meet.google.com/abc-defg-hij", true);
        expect(local.spies.join).toHaveBeenCalledWith(
          expect.objectContaining({ botName: "Atlas (Lares notes)", onBehalfOf: "Fixture" }),
          expect.anything(),
        );
        await expect(
          service.join(actor, botId, "https://meet.google.com/klm-nopq-rst", true),
        ).rejects.toThrow("already in a meeting");
        const sessionId = (await service.list(actor, botId)).meetings[0]!.id;

        await service.work({ sessionId, action: "reconcile" });
        await service.work({ sessionId, action: "reconcile" });
        expect(local.spies.get).toHaveBeenCalledTimes(2);

        local.answer({ status: "failed", error: "signin" });
        await service.work({ sessionId, action: "reconcile" });
        const [meeting] = (await service.list(actor, botId)).meetings;
        expect(meeting).toMatchObject({ status: "failed" });
        const row = await prisma.meetingSession.findUniqueOrThrow({ where: { id: sessionId } });
        expect(row.closedAt).not.toBeNull();

        await service.work({ sessionId, action: "summary" });
        await service.work({ sessionId, action: "summary" });
        const messages = await prisma.message.findMany({ where: { thread: { botId } } });
        expect(messages).toHaveLength(1);
        expect(JSON.stringify(messages[0]!.blocks)).toContain("signed-in people");
      });
    } finally {
      await jobs.close();
      await pool.end();
    }
  });
});
