import { randomUUID } from "node:crypto";
import type { AgentRunRequest, AgentRuntime } from "@lares/adapter-kit";
import type { MeetingTurn, MessageBlock } from "@lares/contracts";
import type { PrismaClient, ThreadEvents } from "@lares/db";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  memberHasModelAccess,
  recordUsage,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@lares/db";
import { bestEffort, getLogger } from "@lares/logging";
import {
  MEETING_NOTES_INSTRUCTIONS,
  meetingNotesMergePrompt,
  meetingNotesPartPrompt,
  meetingNotesPrompt,
} from "./meeting-notes.prompt.js";
import type { MeetingNotes } from "./meeting-service.js";
import { meetingTranscriptText } from "./meeting-transcript.js";

/** About 10,000 tokens, which every model the bots use takes in one request. */
const PART_CHARS = 40_000;
const MAX_PARTS = 8;
const READY_WITHOUT_NOTES =
  "The meeting has ended. Its transcript is ready in Artifacts; ask me about it here.";

interface MeetingNotesDeps {
  prisma: PrismaClient;
  events: ThreadEvents;
  runtime: AgentRuntime;
  resolveModel: (scope: {
    userId: string;
    spaceId: string;
    botId: string;
  }) => Promise<AgentRunRequest["model"]>;
  billingEnabled?: boolean;
}

/**
 * Posts a finished meeting into the bot's chat: its summary and to-do list, or the one sentence
 * that says why the bot had to leave. The model gets no tools, so words spoken in a meeting cannot
 * make the bot do anything.
 */
export function createMeetingNotes(deps: MeetingNotesDeps): MeetingNotes {
  return async (meeting, turns, signal) => {
    const nonce = `meeting-notes:${meeting.id}`;
    const thread = await chatWith(deps.prisma, meeting);
    if (!thread) return;
    const posted = await deps.prisma.message.findFirst({
      where: { threadId: thread.id, clientNonce: nonce },
      select: { id: true },
    });
    if (posted) return;
    const text = turns.length
      ? await write(deps, meeting, turns, signal)
      : await failureSentence(deps.prisma, meeting.id);
    if (text) await post(deps, meeting, thread.id, nonce, text);
  };
}

async function failureSentence(prisma: PrismaClient, id: string) {
  const row = await prisma.meetingSession.findUnique({ where: { id }, select: { error: true } });
  return row?.error;
}

/** The person's chat with this bot: their own with a private bot, else the bot's. */
async function chatWith(
  prisma: PrismaClient,
  meeting: { spaceId: string; userId: string; botId: string },
) {
  const own = await prisma.thread.findFirst({
    where: { spaceId: meeting.spaceId, memberBotId: meeting.botId, memberUserId: meeting.userId },
    select: { id: true },
  });
  return (
    own ??
    prisma.thread.findFirst({
      where: { spaceId: meeting.spaceId, botId: meeting.botId },
      select: { id: true },
    })
  );
}

async function write(
  deps: MeetingNotesDeps,
  meeting: { id: string; spaceId: string; userId: string; botId: string },
  turns: MeetingTurn[],
  signal: AbortSignal,
) {
  const scope = { userId: meeting.userId, spaceId: meeting.spaceId, botId: meeting.botId };
  if (deps.billingEnabled && !(await memberHasModelAccess(deps.prisma, scope))) {
    return READY_WITHOUT_NOTES;
  }
  const transcript = meetingTranscriptText(turns);
  const parts: string[] = [];
  for (let at = 0; at < transcript.length && parts.length < MAX_PARTS; at += PART_CHARS) {
    parts.push(transcript.slice(at, at + PART_CHARS));
  }
  try {
    const model = await deps.resolveModel(scope);
    const ask = async (prompt: string) => {
      const id = `meeting-notes:${randomUUID()}`;
      const onUsage: NonNullable<AgentRunRequest["onUsage"]> = async (event) => {
        await recordUsage(deps.prisma, event, {
          ...scope,
          operationId: id,
          operationKind: "answer",
        });
      };
      for await (const event of deps.runtime.run(
        {
          botId: meeting.botId,
          runId: id,
          threadId: id,
          model,
          prompt,
          instructions: MEETING_NOTES_INSTRUCTIONS,
          history: [],
          tools: [],
          usageOperationKind: "answer",
          onUsage,
        },
        { ...scope, operationId: id, traceId: id, signal },
      )) {
        if (event.type === "usage" && !event.accounted) await onUsage(event);
        if (event.type === "done" && event.text?.trim()) return event.text.trim();
      }
      throw new Error("The model wrote no meeting notes");
    };
    if (parts.length === 1) return await ask(meetingNotesPrompt(transcript));
    const notes: string[] = [];
    for (const [index, part] of parts.entries()) {
      notes.push(await ask(meetingNotesPartPrompt(part, index + 1, parts.length)));
    }
    return await ask(meetingNotesMergePrompt(notes));
  } catch (error) {
    signal.throwIfAborted();
    // Without a working model the person still hears that the transcript is there.
    getLogger().warn("meeting.notes_failed", { "meeting.id": meeting.id, error });
    return READY_WITHOUT_NOTES;
  }
}

async function post(
  deps: MeetingNotesDeps,
  meeting: { spaceId: string; botId: string },
  threadId: string,
  clientNonce: string,
  text: string,
) {
  // Words from a meeting never become a picture the chat would fetch.
  const blocks: MessageBlock[] = [{ kind: "text", text: text.replaceAll("![", "[") }];
  const seq = await deps.prisma.$transaction(async (tx) => {
    const message = await createThreadMessageInTransaction(tx, {
      threadId,
      botId: meeting.botId,
      role: "bot",
      blocks,
      clientNonce,
      markUnread: true,
    });
    const event = await appendEventInTransaction(tx, {
      spaceId: meeting.spaceId,
      threadId,
      botId: meeting.botId,
      type: "thread.message.created",
      payload: { messageId: message.id, role: "bot", blocks },
    });
    return event.seq;
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  await bestEffort("notify meeting notes", deps.events.notify(threadId, seq));
}
