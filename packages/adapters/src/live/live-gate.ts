import { liveActionsRisk } from "@lares/core";
import type { PrismaClient } from "@lares/db";
import {
  USER_COMPUTER_ACT_TOOL,
  USER_COMPUTER_OBSERVE_TOOL,
  USER_COMPUTER_SHELL_TOOL,
  userComputerAppName,
} from "../computers/host/user-computer-tools.js";
import type { UserDeviceGateway } from "../computers/host/user-device-protocol.js";
import { hostScreenAction } from "../computers/screens/host-screen.js";
import type { LiveGrantScope } from "./live-grant.js";
import { activeLiveSession, touchLiveSession } from "./live-grant.js";
import type { LiveJudge } from "./live-judge.js";
import { liveActionPasses } from "./live-judge.js";
import { lastLiveObservation } from "./live-observations.js";

interface LiveGateInput {
  prisma: PrismaClient;
  devices: UserDeviceGateway;
  scope: LiveGrantScope & { runId: string; spaceId: string };
  judge: LiveJudge;
  secrets: string[];
  signal?: AbortSignal;
}

/**
 * What a Live grant says about one call on the person's computer. Undefined when it says
 * nothing, so the usual approval applies: the session is over, or the call reaches another
 * computer. Consequential calls ask every time, whatever was allowed before.
 */
export async function liveGate(
  input: LiveGateInput,
  name: string,
  args: Record<string, unknown>,
): Promise<"allow" | "ask" | undefined> {
  const { prisma, scope } = input;
  const session = await activeLiveSession(prisma, scope);
  if (!session) return undefined;
  const requested = typeof args.computerId === "string" ? args.computerId : session.deviceId;
  if (requested !== session.deviceId) return undefined;
  const device = await input.devices.connected(scope.userId, requested);
  if (device?.deviceId !== session.deviceId) return undefined;
  if (name === USER_COMPUTER_SHELL_TOOL) return "ask";
  if (name === USER_COMPUTER_OBSERVE_TOOL) {
    await touchLiveSession(prisma, session.id);
    return "allow";
  }
  if (name !== USER_COMPUTER_ACT_TOOL) return undefined;
  const parsed = hostScreenAction.array().min(1).safeParse(args.actions);
  // A call that cannot run is left to the tool, which says what is wrong with it.
  if (!parsed.success) return "ask";
  const app = userComputerAppName(args.app);
  const observation = lastLiveObservation(scope.runId, app);
  const risk = liveActionsRisk(parsed.data, observation?.tree);
  const allowed =
    risk === "harmless" ||
    (risk === "judge" &&
      observation !== undefined &&
      (await liveActionPasses(input.judge, {
        app,
        actions: parsed.data,
        observation,
        secrets: input.secrets,
        scope,
        signal: input.signal,
      })));
  if (!allowed) return "ask";
  // Judging takes a moment: a session stopped meanwhile grants nothing.
  if (!(await activeLiveSession(prisma, scope))) return undefined;
  await touchLiveSession(prisma, session.id);
  return "allow";
}
