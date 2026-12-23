import type { UserDeviceGateway } from "@lares/adapters";
import {
  endLiveSession,
  HOST_COMPUTER_DEVICE_ID,
  hasScreenControl,
  renewLiveSession,
  startLiveSession,
  touchLiveSession,
} from "@lares/adapters";
import type { Actor } from "@lares/contracts";
import { ClientError } from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { resolveThreadTarget } from "../threads/thread-target.js";

interface LiveSessionDeps {
  prisma: PrismaClient;
  liveDevices?: Pick<UserDeviceGateway, "connected">;
}

/**
 * Grants one of the caller's own bots one computer for one session. Only the owner's own runs
 * reach a person's computer, so another member's bot is refused here too.
 */
export async function startLive(
  deps: LiveSessionDeps,
  actor: Actor,
  input: { botId: string; deviceId: string | null },
) {
  const target = await resolveThreadTarget(deps.prisma, actor, { botId: input.botId });
  if (target.kind !== "bot" || target.bot.userId !== actor.userId)
    throw new ClientError("BAD_REQUEST", "Live works with your own bots.");
  const deviceId = input.deviceId ?? HOST_COMPUTER_DEVICE_ID;
  const device = await deps.liveDevices?.connected(actor.userId, deviceId);
  if (device?.deviceId !== deviceId || !hasScreenControl(device.platform))
    throw new ClientError(
      "CONFLICT",
      "Turn on “Let bots use this computer” in Settings, then start Live again.",
    );
  const session = await startLiveSession(deps.prisma, {
    spaceId: actor.spaceId,
    userId: actor.userId,
    botId: target.botId,
    threadId: target.threadId,
    deviceId,
  });
  return { sessionId: session.id };
}

export async function renewLive(
  deps: LiveSessionDeps,
  actor: Actor,
  input: { sessionId: string; spoke?: boolean },
) {
  const active = await renewLiveSession(deps.prisma, actor, input.sessionId);
  if (active && input.spoke) await touchLiveSession(deps.prisma, input.sessionId);
  return { active };
}

/** Revokes first, so nothing still running can act under the grant, then returns its chat. */
export function endLive(deps: LiveSessionDeps, actor: Actor, sessionId: string) {
  return endLiveSession(deps.prisma, actor, sessionId);
}
