import type { AgentRunRequest } from "@lares/adapter-kit";
import { screenShareFrames, screenShareKey, screenShareRefusal } from "@lares/adapters";
import type { Actor } from "@lares/contracts";
import { SCREEN_SHARE_MAX_FRAME_BYTES } from "@lares/contracts";
import { ClientError, ScreenShareRefusedError } from "@lares/core";
import type { PrismaClient, ThreadEvents } from "@lares/db";
import { privacyModeOn } from "@lares/db";
import { resolveThreadTarget } from "../threads/thread-target.js";

type ModelScope = { userId: string; spaceId: string; botId: string };

interface ScreenShareDeps {
  prisma: PrismaClient;
  events: ThreadEvents;
  resolveModel?: (scope: ModelScope) => Promise<AgentRunRequest["model"]>;
}

const JPEG_START = [0xff, 0xd8, 0xff];

/**
 * The caller's own screen into their own chat or call. The thread is resolved for the caller,
 * so nobody else's chat is reachable, and frames are keyed by the caller, so they only ever
 * reach that person's own turns. A group's members see a content-free marker that a share is on.
 */
export async function shareScreen(
  deps: ScreenShareDeps,
  actor: Actor,
  input: {
    botId?: string;
    groupId?: string;
    state: "check" | "start" | "frame" | "stop";
    frame?: string;
  },
) {
  const target = await resolveThreadTarget(deps.prisma, actor, input);
  const key = screenShareKey(actor.userId, target.threadId);
  const botIds = target.kind === "bot" ? [target.botId] : target.memberBotIds;
  if (input.state === "frame") {
    const bytes = input.frame ? Buffer.from(input.frame, "base64") : undefined;
    if (
      !bytes ||
      bytes.length === 0 ||
      bytes.length > SCREEN_SHARE_MAX_FRAME_BYTES ||
      !JPEG_START.every((byte, index) => bytes[index] === byte)
    )
      throw new ClientError("BAD_REQUEST", "That is not a screen picture.");
    if (!screenShareFrames.add(key, new Uint8Array(bytes)))
      throw new ClientError("CONFLICT", "Screen sharing is not on.");
    return;
  }
  const mark = (sharing: boolean) =>
    deps.events.append({
      spaceId: actor.spaceId,
      threadId: target.threadId,
      botId: botIds[0]!,
      type: "thread.meta",
      payload: { screenShare: { userId: actor.userId, sharing } },
    });
  if (input.state === "stop") {
    screenShareFrames.clear(key);
    await mark(false);
    return;
  }
  // Check and start: refuse here, in plain words, when no bot of the chat may see the screen.
  if (!deps.resolveModel) throw new ClientError("SERVICE_UNAVAILABLE", "Screen sharing is off.");
  const privacyMode = await privacyModeOn(deps.prisma, actor.userId);
  let refusal: ReturnType<typeof screenShareRefusal>;
  for (const botId of botIds) {
    const model = await deps.resolveModel({ userId: actor.userId, spaceId: actor.spaceId, botId });
    refusal = screenShareRefusal(model, privacyMode);
    if (!refusal) break;
  }
  if (refusal) throw new ScreenShareRefusedError(refusal);
  if (input.state === "check") return;
  screenShareFrames.begin(key);
  await mark(true);
}

/** A call that ended takes its share with it. */
export function endScreenShare(actor: Actor, threadId: string) {
  screenShareFrames.clear(screenShareKey(actor.userId, threadId));
}
