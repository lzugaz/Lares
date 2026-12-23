import type { AgentRuntime } from "@lares/adapter-kit";
import { LIVE_IDLE_MS } from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { describe, expect, it } from "vitest";
import {
  USER_COMPUTER_ACT_TOOL,
  USER_COMPUTER_OBSERVE_TOOL,
  USER_COMPUTER_SHELL_TOOL,
} from "../computers/host/user-computer-tools.js";
import type { UserDeviceGateway } from "../computers/host/user-device-protocol.js";
import { liveGate } from "./live-gate.js";
import { rememberLiveObservation } from "./live-observations.js";
import { followLiveModel } from "./live-run.js";

function setup(options: { judge?: string; session?: Record<string, unknown> } = {}) {
  const row = {
    id: "session",
    userId: "owner",
    botId: "bot",
    threadId: "chat",
    deviceId: "mac",
    endedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    lastActiveAt: new Date(),
    ...options.session,
  };
  const prisma = {
    liveSession: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        Object.entries(where).every(([key, value]) => row[key as keyof typeof row] === value)
          ? row
          : null,
      updateMany: async () => ({ count: 1 }),
    },
  } as unknown as PrismaClient;
  const devices = {
    connected: async (_userId: string, deviceId: string) => ({ deviceId, platform: "darwin" }),
  } as unknown as UserDeviceGateway;
  let judged = 0;
  const runtime = {
    async *run() {
      judged += 1;
      yield { type: "done", text: options.judge ?? '{"decision":"pass"}' };
    },
  } as unknown as AgentRuntime;
  const gate = (
    name: string,
    args: Record<string, unknown> = {},
    scope: Partial<Record<"userId" | "botId" | "threadId" | "sessionId", string>> = {},
  ) =>
    liveGate(
      {
        prisma,
        devices,
        secrets: [],
        judge: {
          runtime,
          model: {} as never,
          acceptsImages: false,
          onUsage: async () => undefined,
        },
        scope: {
          sessionId: "session",
          userId: "owner",
          botId: "bot",
          threadId: "chat",
          runId: "run",
          spaceId: "space",
          ...scope,
        },
      },
      name,
      args,
    );
  return { gate, judged: () => judged };
}

const click = { app: "Notes", actions: [{ kind: "click", element: 1 }] };
const look = () => rememberLiveObservation("run", { app: "Notes", tree: "[1] AXButton New note" });

describe("the Live grant", () => {
  it("judges with the account now serving the turn", () => {
    const live = { sessionId: "session", deviceId: "mac", acceptsImages: false };
    const run = { ...live, model: { provider: "openai", id: "m", apiKey: "used-up" } };
    followLiveModel(run, { provider: "openai", id: "m", apiKey: "next" });
    expect(run.model.apiKey).toBe("next");
  });

  it("covers only its own person, bot, chat and computer", async () => {
    const { gate } = setup();
    expect(await gate(USER_COMPUTER_OBSERVE_TOOL, { app: "Notes" })).toBe("allow");
    for (const scope of [{ userId: "x" }, { botId: "x" }, { threadId: "x" }, { sessionId: "x" }])
      expect(await gate(USER_COMPUTER_OBSERVE_TOOL, {}, scope)).toBeUndefined();
    expect(await gate(USER_COMPUTER_OBSERVE_TOOL, { computerId: "other" })).toBeUndefined();
  });

  it.each([
    ["ended", { endedAt: new Date() }],
    ["unrenewed", { expiresAt: new Date(Date.now() - 1) }],
    ["idle", { lastActiveAt: new Date(Date.now() - LIVE_IDLE_MS) }],
  ])("grants nothing once %s", async (_name, session) => {
    const { gate } = setup({ session });
    look();
    expect(await gate(USER_COMPUTER_OBSERVE_TOOL)).toBeUndefined();
    expect(await gate(USER_COMPUTER_ACT_TOOL, click)).toBeUndefined();
  });

  it("always asks for a command, and for typing a line break", async () => {
    const { gate, judged } = setup();
    expect(await gate(USER_COMPUTER_SHELL_TOOL, { command: "ls" })).toBe("ask");
    look();
    const typed = { app: "Notes", actions: [{ kind: "type", text: "hi\n" }] };
    expect(await gate(USER_COMPUTER_ACT_TOOL, typed)).toBe("ask");
    expect(judged()).toBe(0);
  });

  it("runs a judged step only on a clean pass over a window it has seen", async () => {
    look();
    expect(await setup().gate(USER_COMPUTER_ACT_TOOL, click)).toBe("allow");
    for (const judge of ['{"decision":"ask"}', "sure, go ahead", ""])
      expect(await setup({ judge }).gate(USER_COMPUTER_ACT_TOOL, click)).toBe("ask");
    const unseen = { app: "Mail", actions: click.actions };
    expect(await setup().gate(USER_COMPUTER_ACT_TOOL, unseen)).toBe("ask");
  });
});
