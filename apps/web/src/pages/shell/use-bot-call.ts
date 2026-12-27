import type { Bot, Group, VoiceStatus } from "@lares/contracts";
import type { CallState } from "../../lib/calls/call-session";
import { setCallMinimized, startCall, useCallSession } from "../../lib/calls/call-session";

/** The bot or group a call is placed to. */
export type CallChat = { bot?: Bot; group?: Group };

/** Whether the call in progress is with this bot or group. */
export function inCallWith(call: CallState | null, chat: CallChat): boolean {
  if (!call) return false;
  return chat.group
    ? call.group?.id === chat.group.id
    : Boolean(chat.bot) && call.botId === chat.bot?.id;
}

/** How a call with one bot is carried when the person turned live calls on. */
export function liveCallOption(voiceStatus: VoiceStatus | null | undefined) {
  return voiceStatus?.liveCall
    ? { channel: voiceStatus.liveCall.channel, normalVoice: voiceStatus.ready }
    : undefined;
}

/** The call in progress, and calling a bot or group from the chat. */
export function useBotCall({
  voiceStatus,
  openVoiceSettings,
}: {
  voiceStatus: VoiceStatus | null;
  openVoiceSettings: () => void;
}) {
  const call = useCallSession();
  /** Calls a bot, or opens voice settings first when no voice is connected. */
  function callBot(bot: Bot) {
    if (!voiceStatus?.ready && !voiceStatus?.liveCall) {
      openVoiceSettings();
      return;
    }
    startCall({
      botId: bot.id,
      botName: bot.name,
      botColor: bot.color,
      botAvatarSet: bot.avatarSet,
      transcribe: voiceStatus ? Boolean(voiceStatus.transcribe) : undefined,
      partials: voiceStatus?.liveTranscription,
      threadId: bot.threadId,
      live: liveCallOption(voiceStatus),
    });
  }
  /** Calls every bot of a group chat: they answer one after another, each in its own voice. */
  function callGroup(group: Group) {
    if (!voiceStatus?.ready) {
      openVoiceSettings();
      return;
    }
    startCall({
      botId: "",
      botName: group.name,
      group: { id: group.id, members: group.members },
      transcribe: voiceStatus ? Boolean(voiceStatus.transcribe) : undefined,
      partials: voiceStatus?.liveTranscription,
      threadId: group.threadId,
    });
  }
  /** Returns to the call with this bot or group when there is one, or starts it. */
  function openCall(chat: CallChat) {
    if (inCallWith(call, chat)) setCallMinimized(false);
    else if (chat.group) callGroup(chat.group);
    else if (chat.bot) callBot(chat.bot);
  }
  return { call, callBot, openCall };
}
