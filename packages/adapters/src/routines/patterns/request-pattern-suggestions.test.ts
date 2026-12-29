import type { JobPublisher } from "@lares/adapter-kit";
import type { PrismaClient } from "@lares/db";
import { STRATEGIC_INITIATIVE_NONCE_PREFIX } from "@lares/db";
import { describe, expect, it, vi } from "vitest";
import { strategicInitiativeToolAllowed } from "../strategic-initiative.js";
import { requestPatternPrompt } from "./request-pattern.prompt.js";
import { reconcileRequestPatterns } from "./request-pattern-suggestions.js";

const now = new Date("2026-11-20T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const chai = [1, 2, 3].map((n) => ({
  prompt: "chai shops open near me",
  createdAt: new Date(now.getTime() - n * DAY),
}));

function setup(options: {
  members?: string[];
  mode?: "shared" | "private";
  tasks?: Array<{ prompt: string; createdAt: Date }>;
  earlier?: Array<{ clientNonce: string; createdAt: Date }>;
}) {
  const mode = options.mode ?? "private";
  const members = (options.members ?? ["u1"]).map((userId) => ({ userId }));
  const bot = { id: "b1", userId: "u1", conversationMode: mode };
  const created: Array<{ clientNonce: string; prompt?: string }> = [];
  const taskWhere: unknown[] = [];
  const prisma = {
    thread: {
      findMany: vi.fn(async ({ where }: { where: { id?: unknown } }) =>
        where.id
          ? []
          : [
              {
                id: "t1",
                spaceId: "s1",
                memberUserId: mode === "private" ? "u1" : null,
                bot: mode === "shared" ? bot : null,
                memberBot: mode === "private" ? bot : null,
                space: { memberships: members },
              },
            ],
      ),
    },
    message: { findMany: vi.fn(async () => []) },
    run: {
      groupBy: vi.fn(async () => []),
      findMany: vi.fn(async ({ where }: { where: { userId?: string } }) =>
        where.userId ? [] : (options.earlier ?? []),
      ),
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: { clientNonce: string } }) => {
        created.push({ clientNonce: data.clientNonce });
        return { id: "r1" };
      }),
    },
    task: {
      findMany: vi.fn(async ({ where }: { where: unknown }) => {
        taskWhere.push(where);
        return options.tasks ?? chai;
      }),
      create: vi.fn(async ({ data }: { data: { prompt: string } }) => {
        created.push({ clientNonce: "", prompt: data.prompt });
        return { id: "task1" };
      }),
    },
    user: { findUnique: vi.fn(async () => ({ timezone: "UTC" })) },
    routine: { findMany: vi.fn(async () => [{ name: "Morning news" }]) },
    spaceMember: { findUnique: vi.fn(async () => ({ id: "m1" })) },
    bot: { findFirst: vi.fn(async () => ({ id: "b1" })) },
    $queryRaw: vi.fn(async () => []),
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(prisma)),
  };
  const enqueue = vi.fn(async () => undefined);
  const jobs = { enqueue } as unknown as JobPublisher;
  const run = () =>
    reconcileRequestPatterns({
      prisma: prisma as unknown as PrismaClient,
      jobs,
      now,
      pageSize: 10,
    });
  return { run, created, taskWhere };
}

describe("reconcileRequestPatterns", () => {
  it("queues one suggestion run for a repeated request, scoped to that member", async () => {
    const { run, created, taskWhere } = setup({});
    expect(await run()).toBe(1);
    expect(created.find((item) => item.clientNonce)?.clientNonce).toMatch(
      new RegExp(`^${STRATEGIC_INITIATIVE_NONCE_PREFIX}:pattern:t1:`),
    );
    expect(created.find((item) => item.prompt)?.prompt).toContain("chai shops open near me");
    expect(taskWhere[0]).toMatchObject({ threadId: "t1", userId: "u1" });
  });

  it("stays silent below the threshold", async () => {
    expect(await setup({ tasks: chai.slice(0, 2) }).run()).toBe(0);
  });

  it("never proposes a pattern it proposed before, however it was answered", async () => {
    const earlier = [
      {
        clientNonce: `${STRATEGIC_INITIATIVE_NONCE_PREFIX}:pattern:t1:chai-near-open`,
        createdAt: new Date(now.getTime() - 20 * DAY),
      },
    ];
    expect(await setup({ earlier }).run()).toBe(0);
  });

  it("waits a week after any suggestion in the chat", async () => {
    const earlier = [
      {
        clientNonce: `${STRATEGIC_INITIATIVE_NONCE_PREFIX}:pattern:t1:report-sales-weekly`,
        createdAt: new Date(now.getTime() - 2 * DAY),
      },
    ];
    expect(await setup({ earlier }).run()).toBe(0);
  });

  it("skips a shared chat with several members, so nobody's habits reach the others", async () => {
    expect(await setup({ mode: "shared", members: ["u1", "u2"] }).run()).toBe(0);
    expect(await setup({ mode: "shared", members: ["u1"] }).run()).toBe(1);
  });

  it("offers only ask_user; the routine comes from the person's own turn after their yes", () => {
    const run = {
      trigger: "routine",
      clientNonce: `${STRATEGIC_INITIATIVE_NONCE_PREFIX}:pattern:t1:chai-near-open`,
    };
    expect(strategicInitiativeToolAllowed("ask_user", run)).toBe(true);
    expect(strategicInitiativeToolAllowed("schedule_create", run)).toBe(false);
    const prompt = requestPatternPrompt(
      { signature: ["chai"], examples: ["chai near me"], count: 3, hour: 6 },
      [],
    );
    expect(prompt).toContain("If they say yes, create the routine with schedule_create");
  });
});
