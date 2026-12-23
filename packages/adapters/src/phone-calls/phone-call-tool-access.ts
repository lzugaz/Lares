import { isBackgroundRunTrigger } from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { findDefaultVoiceCredential } from "@lares/db";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { hasCallVoice } from "../voice/call-voice.js";
import { createVoiceProvider, isVoiceProviderId } from "../voice/voice-factory.js";

/**
 * Which phone call tools a run is offered. Calls belong to the owner's own app chat, never a
 * group or a channel; reading one is also offered in the wake after it ends, and placing one
 * needs a run the owner started and a voice connection that can hold a live conversation.
 * Calling the person in the app also reaches a member in their private chat, unless they turned
 * bot calls off; other members of a shared Space reach the bot by message.
 */
export async function phoneCallToolAccess(
  deps: Pick<ExecutorDeps, "botCallsAllowed" | "phoneCalls" | "prisma">,
  run: { userId: string; spaceId: string; trigger: string },
  parts: {
    records: {
      bot: { userId: string };
      conversationThread: { groupId: string | null; externalConversationId: string | null };
      nonOwnerChatRun: boolean;
      privateMemberUserId: string | null;
    };
    capabilities: { ownerStartedRun: boolean; voiceCall: boolean };
  },
): Promise<{
  phoneCallsEnabled: boolean;
  readPhoneCallsEnabled: boolean;
  placeCallsEnabled: boolean;
}> {
  const { bot, conversationThread: thread, nonOwnerChatRun, privateMemberUserId } = parts.records;
  const readPhoneCallsEnabled =
    Boolean(deps.phoneCalls?.enabled(run.spaceId)) &&
    run.userId === bot.userId &&
    !thread.groupId &&
    !thread.externalConversationId &&
    !nonOwnerChatRun &&
    !isBackgroundRunTrigger(run.trigger);
  return {
    phoneCallsEnabled:
      Boolean(deps.botCallsAllowed) &&
      (run.userId === bot.userId || privateMemberUserId === run.userId) &&
      !thread.externalConversationId &&
      (
        await deps.prisma.user.findUnique({
          where: { id: run.userId },
          select: { botCalls: true },
        })
      )?.botCalls === true &&
      (await hasCallVoice(deps.prisma, run.userId)),
    readPhoneCallsEnabled,
    placeCallsEnabled:
      readPhoneCallsEnabled &&
      parts.capabilities.ownerStartedRun &&
      !parts.capabilities.voiceCall &&
      (await realtimeVoiceReady(deps.prisma, run)),
  };
}

async function realtimeVoiceReady(
  prisma: PrismaClient,
  owner: { userId: string; spaceId: string },
): Promise<boolean> {
  const credential = await findDefaultVoiceCredential(prisma, {
    userId: owner.userId,
    spaceId: owner.spaceId,
  });
  if (!credential || !isVoiceProviderId(credential.provider)) return false;
  return createVoiceProvider(credential.provider).describe().capabilities.realtime === true;
}
