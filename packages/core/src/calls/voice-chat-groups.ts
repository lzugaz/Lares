import type { MessageBlock } from "@lares/contracts";
import { sliceWellFormed } from "../primitives/utf8.js";
import { speechFromBlocks } from "./speech-text.js";

/** The fields grouping reads; web `ThreadMessage` and mobile `MobileMessage` both satisfy it. */
export type VoiceChatMessage = {
  id: string;
  role: string;
  runId?: string;
  botId?: string;
  callId?: string;
  createdAt?: string;
  blocks: MessageBlock[];
};

export type VoiceChatGroup<T extends VoiceChatMessage = VoiceChatMessage> = {
  kind: "voiceChat";
  /**
   * List key. One call is one group, so keying off the call (not its first message) also
   * survives an older page extending it without remounting the card.
   */
  key: string;
  callId: string;
  messages: T[];
  /** The `voice_call` message the bot left when it hung up; it closes the group. */
  marker?: T;
};
export type ThreadItem<T extends VoiceChatMessage = VoiceChatMessage> =
  | { kind: "message"; message: T }
  | VoiceChatGroup<T>;

const SUMMARY_MAX = 120;

/**
 * Collects each call's messages into one group, placed where the call began: a user message
 * carrying the call's `callId`, or a bot reply to a run already in the group. A typed message
 * stays outside and ends what bot replies can join by run, even when it reuses the run of a
 * call turn; the call's next turn carries on in the same group. The bot's `voice_call` marker
 * closes it, so the work done after hanging up renders as chat.
 */
export function groupVoiceChats<T extends VoiceChatMessage>(messages: T[]): ThreadItem<T>[] {
  const items: ThreadItem<T>[] = [];
  const calls = new Map<string, { group: VoiceChatGroup<T>; runIds: Set<string> }>();
  let open: { group: VoiceChatGroup<T>; runIds: Set<string> } | undefined;
  const join = (call: { group: VoiceChatGroup<T>; runIds: Set<string> }, message: T) => {
    call.group.messages.push(message);
    open = call;
    if (isCallMarker(message)) {
      call.group.marker = message;
      open = undefined;
      return;
    }
    // A request belongs to the calling run, not to a spoken turn.
    if (message.callId && message.runId && message.blocks[0]?.kind !== "call_request") {
      call.runIds.add(message.runId);
    }
  };
  for (const message of messages) {
    if (message.callId) {
      let call = calls.get(message.callId);
      if (!call) {
        const group: VoiceChatGroup<T> = {
          kind: "voiceChat",
          key: `call:${message.callId}`,
          callId: message.callId,
          messages: [],
        };
        call = { group, runIds: new Set() };
        calls.set(message.callId, call);
        items.push(group);
        join(call, message);
        continue;
      }
      // A reply that lands after the hang-up is chat.
      if (!call.group.marker || message.role !== "bot") {
        join(call, message);
        continue;
      }
    } else if (open && message.role === "bot" && message.runId && open.runIds.has(message.runId)) {
      join(open, message);
      continue;
    }
    // A bot's working line is not a message someone sent: it leaves the call open.
    if (!message.id.startsWith("progress:")) open = undefined;
    items.push({ kind: "message", message });
  }
  return items;
}

/** What was said in a message: its words and questions, never tool activity or status lines. */
export function callSpokenText(blocks: readonly MessageBlock[]): string {
  return speechFromBlocks(
    blocks.filter(
      (block) =>
        block.kind === "text" ||
        block.kind === "ask" ||
        (block.kind === "progress" && !block.activity),
    ),
  ).trim();
}

type CallTranscriptLine = {
  /** The message the line starts with. */
  id: string;
  /** Every message it covers, so a jump to any of them finds it. */
  messageIds: string[];
  role: string;
  botId?: string;
  text: string;
};

/**
 * The call as turns: what one speaker said in a row is one line, so a reply posted in several
 * messages reads whole. The call's own request and marker are the card's lines, not turns.
 */
export function callTranscript(group: VoiceChatGroup): CallTranscriptLine[] {
  const lines: CallTranscriptLine[] = [];
  for (const message of group.messages) {
    const own = message === group.marker || message.blocks[0]?.kind === "call_request";
    const text = own ? "" : callSpokenText(message.blocks);
    const last = lines.at(-1);
    if (last && (!text || (last.role === message.role && last.botId === message.botId))) {
      last.messageIds.push(message.id);
      if (text) last.text = last.text ? `${last.text} ${text}` : text;
      continue;
    }
    lines.push({
      id: message.id,
      messageIds: [message.id],
      role: message.role,
      botId: message.botId,
      text,
    });
  }
  return lines;
}

/** Newest bot turn still inside this call's open card. Typed turns and wrap-up sit outside. */
export function latestSpokenCallReply<T extends VoiceChatMessage>(
  messages: T[],
  callId: string,
): T | undefined {
  const groups = groupVoiceChats(messages).filter(
    (item): item is VoiceChatGroup<T> => item.kind === "voiceChat" && item.callId === callId,
  );
  const group = groups.at(-1);
  if (!group || group.marker) return undefined;
  for (let index = group.messages.length - 1; index >= 0; index -= 1) {
    const message = group.messages[index];
    if (message?.role === "bot") return message;
  }
  return undefined;
}

function isCallMarker(message: VoiceChatMessage): boolean {
  return message.role === "bot" && message.blocks[0]?.kind === "voice_call";
}

/** The title the bot hung up with, else the first sentence of its first spoken reply. */
export function voiceChatSummary(group: VoiceChatGroup): string {
  const marker = group.marker?.blocks[0];
  const title = marker?.kind === "voice_call" ? marker.title.trim() : "";
  if (title) return title;
  let spoken = "";
  for (const message of group.messages) {
    if (message.role !== "bot" || message === group.marker) continue;
    spoken = callSpokenText(message.blocks);
    if (spoken) break;
  }
  if (!spoken) return "";
  const end = spoken.search(/[.!?](\s|$)/u);
  const sentence = end === -1 ? spoken : spoken.slice(0, end + 1);
  return sentence.length > SUMMARY_MAX
    ? `${sliceWellFormed(sentence, SUMMARY_MAX - 1).trimEnd()}…`
    : sentence;
}

/** The connected time the caller recorded, else whole seconds between the first and last message. */
export function voiceChatDuration(group: VoiceChatGroup): number {
  const marker = group.marker?.blocks[0];
  if (marker?.kind === "voice_call" && marker.durationSeconds !== undefined) {
    return marker.durationSeconds;
  }
  const request = group.messages[0]?.blocks[0];
  if (request?.kind === "call_request" && request.durationSeconds !== undefined) {
    return request.durationSeconds;
  }
  const first = group.messages[0];
  const last = group.messages[group.messages.length - 1];
  if (!first || !last) return 0;
  const seconds = (Date.parse(last.createdAt ?? "") - Date.parse(first.createdAt ?? "")) / 1000;
  return Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
}
