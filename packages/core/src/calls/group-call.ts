import type { MessageBlock } from "@lares/contracts";
import { speechFromBlocks } from "./speech-text.js";

/** One bot's finished reply that a group call has still to say. */
export type GroupCallReply = { id: string; botId: string; name: string; text: string };

type GroupCallMessage = {
  id: string;
  role: string;
  botId?: string;
  runId?: string;
  blocks: MessageBlock[];
};

/**
 * The replies to the caller's latest turn still to be said, oldest first: finished messages
 * from the group's bots that were not said, and not cut off by the caller talking over them.
 */
export function groupCallReplies<T extends GroupCallMessage>(
  messages: readonly T[],
  members: readonly { botId: string; name: string }[],
  skip: { said: ReadonlySet<string>; droppedRunIds: ReadonlySet<string> },
  isFinished: (message: T) => boolean,
): GroupCallReply[] {
  const turnIndex = messages.findLastIndex((message) => message.role === "user");
  const replies: GroupCallReply[] = [];
  for (const message of messages.slice(turnIndex + 1)) {
    const member = members.find((candidate) => candidate.botId === message.botId);
    if (message.role !== "bot" || !member || !isFinished(message)) continue;
    if (skip.said.has(message.id) || (message.runId && skip.droppedRunIds.has(message.runId)))
      continue;
    // A message with nothing to say (a card, a tool step) is never said.
    const text = speechFromBlocks(message.blocks);
    if (text) replies.push({ id: message.id, botId: member.botId, name: member.name, text });
  }
  return replies;
}

/**
 * Says a group call's replies one at a time, each through `say`, so two bots never talk at once.
 * `drop` forgets everything queued and turns what is playing into a no-op for the caller.
 */
export function createGroupReplyQueue(say: (reply: GroupCallReply) => Promise<unknown>) {
  let epoch = 0;
  let pending = 0;
  let tail: Promise<unknown> = Promise.resolve();
  return {
    /** Something is queued or being said, even between two replies. */
    get busy(): boolean {
      return pending > 0;
    },
    /** `onDrained` runs once this reply and everything queued before it has been said. */
    enqueue(reply: GroupCallReply, onDrained: () => void): void {
      const mine = epoch;
      pending += 1;
      tail = tail
        .then(() => (mine === epoch ? say(reply) : undefined))
        .catch(() => undefined)
        .then(() => {
          if (mine !== epoch) return;
          pending -= 1;
          if (pending === 0) onDrained();
        });
    },
    drop(): void {
      epoch += 1;
      pending = 0;
    },
  };
}

/** The chat a call is in, as the thread RPCs take it: a bot's own chat or a group's. */
export function callChat(call: { botId: string; group?: { id: string } }) {
  return call.group ? { groupId: call.group.id } : { botId: call.botId };
}

export function sameCallChat(a: ReturnType<typeof callChat>, b: ReturnType<typeof callChat>) {
  return a.groupId === b.groupId && a.botId === b.botId;
}
