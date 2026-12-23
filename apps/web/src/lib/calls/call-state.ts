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
}
