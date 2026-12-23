import { randomUUID } from "node:crypto";
import type { AgentRunRequest } from "@lares/adapter-kit";
import { liveSessionIdFromClientNonce } from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { recordUsage } from "@lares/db";
import { modelAcceptsImageInput } from "../models/model-vision.js";
import type { LiveRun, RunContext } from "../runs/assembly/run-context.js";
import { liveGate } from "./live-gate.js";
import { activeLiveSession } from "./live-grant.js";

/** The Live session a run was said in, when it is still on for exactly this person, bot and chat. */
export async function loadLiveRun(
  prisma: PrismaClient,
  input: {
    clientNonce: string | null | undefined;
    userId: string;
    botId: string;
    threadId: string;
    model: AgentRunRequest["model"];
  },
): Promise<LiveRun | undefined> {
  const sessionId = liveSessionIdFromClientNonce(input.clientNonce);
  if (!sessionId) return undefined;
  const { userId, botId, threadId, model } = input;
  const session = await activeLiveSession(prisma, { sessionId, userId, botId, threadId });
  if (!session) return undefined;
  return {
    sessionId,
    deviceId: session.deviceId,
    model,
    acceptsImages: modelAcceptsImageInput(model.provider, model.id, model.acceptsImages),
  };
}

/** The judge follows the turn to the model and account now serving it. */
export function followLiveModel(live: LiveRun, model: AgentRunRequest["model"]): void {
  live.model = model;
  live.acceptsImages = modelAcceptsImageInput(model.provider, model.id, model.acceptsImages);
}

/** `liveGate` with what a run knows about itself. */
export async function liveGateForRun(
  ctx: RunContext,
  name: string,
  args: Record<string, unknown>,
): Promise<"allow" | "ask" | undefined> {
  const { live, run, runId, bot, thread, deps } = ctx;
  const userId = ctx.source.userComputerOwner;
  if (!live || !userId || !deps.userDevices) return undefined;
  const scope = {
    sessionId: live.sessionId,
    userId,
    botId: bot.id,
    threadId: thread.id,
    spaceId: run.spaceId,
    runId,
  };
  return liveGate(
    {
      prisma: deps.prisma,
      devices: deps.userDevices,
      scope,
      secrets: ctx.secrets,
      signal: ctx.context.signal,
      judge: {
        runtime: deps.runtime,
        model: live.model,
        acceptsImages: live.acceptsImages,
        onUsage: (event) =>
          recordUsage(deps.prisma, event, {
            spaceId: run.spaceId,
            botId: bot.id,
            userId: run.userId,
            runId,
            parentRunId: runId,
            operationId: `live-judge:${runId}:${randomUUID()}`,
          }),
      },
    },
    name,
    args,
  );
}
