import type { BotAvatarSet, GroupMember } from "@lares/contracts";
import type { CallExchange } from "@lares/core";

/** `ringing` until the call picks up; the rest describe the conversation. */
type CallPhase = "ringing" | "listening" | "thinking" | "speaking";

export interface CallState {
  /** Empty in a group call, whose bots are in `group`. */
  botId: string;
  /** Set for a call in a group chat: the bots take turns on it, each in its own voice. */
  group?: { id: string; members: GroupMember[] };
  botName: string;
  botColor: string;
  botAvatarSet?: BotAvatarSet;
  /** When the call picked up; null while it is still ringing. */
  connectedAt: number | null;
  phase: CallPhase;
  muted: boolean;
  /** The call window is tucked away; the call keeps running. */
  minimized: boolean;
  transcriptOpen: boolean;
  caption: string;
  heard: string;
  exchanges: CallExchange[];
  /** The caller's turn has ended and is being written out. */
  transcribing: boolean;
  /** Which call card in the chat is this one, while it runs. */
  callId: string;
  /** Set while a live speech service carries the call, and left `failed` when it cannot. */
  live?: "on" | "failed";
  /** The normal voice can take over a live call that failed. */
  normalVoice?: boolean;
}

/** Who to call, and how the call is carried. */
export type StartCall = {
  botId: string;
  botName: string;
  botColor?: string;
  botAvatarSet?: BotAvatarSet;
  group?: CallState["group"];
  transcribe?: boolean;
  /** Transcribe while the caller speaks: the transcriber runs here and costs nothing. */
  partials?: boolean;
  autoLanguage?: boolean;
  /** The bot called and the user picked up: no ringing, and the bot speaks first. */
  answered?: { callId: string; opening: string };
  /** The chat the call was placed from; a turn after the bot moves this person elsewhere ends it. */
  threadId?: string;
  /** Carry the call over the live speech service the person turned on. */
  live?: { channel: string; normalVoice: boolean };
};
