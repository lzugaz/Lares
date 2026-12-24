import { randomUUID } from "node:crypto";
import { isBackgroundRunTrigger } from "@lares/core";
import type { PrismaClient, ThreadEvents, WaitingItemKind } from "@lares/db";
import { openWaitingItem, recordUsage, storedMessageBlocks } from "@lares/db";
import { bestEffort } from "@lares/logging";
import type { RunContext } from "../assembly/run-context.js";
import { replyWaitsOnPerson } from "./reply-judge.js";
import { openCardName } from "./waiting-state.js";

/** A reply this soon after someone wrote reaches them in the chat, so nothing needs judging. */
const ATTENDED_REPLY_MS = 60_000;

type WaitingRun = {
  id: string;
  spaceId: string;
  userId: string;
  botId: string;
  threadId: string;
};

async function open(
  deps: { prisma: PrismaClient; events: Pick<ThreadEvents, "publishSpaceChange"> },
  run: WaitingRun,
  kind: WaitingItemKind,
  subjectId: string,
) {
  await openWaitingItem(deps.prisma, {
    spaceId: run.spaceId,
    userId: run.userId,
    botId: run.botId,
    threadId: run.threadId,
    kind,
    subjectId,
  });
  // The run's own change signal went out before this row existed.
  await deps.events.publishSpaceChange?.(run.spaceId, "runs");
}

/** A failed run the person has been told about: listed, and followed up until they see it. */
export async function openFailureWait(
  deps: { prisma: PrismaClient; events: Pick<ThreadEvents, "publishSpaceChange"> },
  run: WaitingRun & { trigger: string },
): Promise<void> {
  if (isBackgroundRunTrigger(run.trigger)) return;
  await bestEffort("record a failure to follow up", open(deps, run, "failure", run.id));
}

type CompletionWait = { need: "connect"; app: string } | { need: "reply" };

/**
 * What a turn that has ended still needs from the person: a sign-in card they have not used, or
 * a question written in the reply instead of asked with a card. Records it for follow-up.
 */
export async function openCompletionWait(
  ctx: RunContext,
  input: {
    /** The visible reply, or empty when this turn's words are not for the person. */
    reply: string;
  },
): Promise<CompletionWait | null> {
  const { deps, run, runId, bot, thread } = ctx;
  const target = { ...run, id: runId, botId: bot.id, threadId: thread.id };
  const messages = await deps.prisma.message.findMany({
    where: { runId, role: "bot" },
    orderBy: { seq: "desc" },
  });
  for (const message of messages) {
    const app = openCardName(storedMessageBlocks(message));
    if (app === null) continue;
    await open(deps, target, "card", message.id);
    return { need: "connect", app };
  }
  const last = messages.at(0);
  const model = ctx.state.servingModel;
  if (!input.reply || !last || !model) return null;
  const justWrote = await deps.prisma.message.findFirst({
    where: {
      threadId: thread.id,
      role: "user",
      createdAt: { gt: new Date(Date.now() - ATTENDED_REPLY_MS) },
    },
    select: { id: true },
  });
  if (justWrote) return null;
  const waits = await replyWaitsOnPerson(
    {
      runtime: deps.runtime,
      model,
      onUsage: (event) =>
        recordUsage(deps.prisma, event, {
          spaceId: run.spaceId,
          botId: bot.id,
          userId: run.userId,
          runId,
          parentRunId: runId,
          operationId: `reply-waiting:${runId}:${randomUUID()}`,
        }),
    },
    input.reply,
    { runId, spaceId: run.spaceId, userId: run.userId, botId: bot.id, threadId: thread.id },
  );
  if (!waits) return null;
  // Only the newest question in a chat is still the one being waited on.
  await deps.prisma.waitingItem.deleteMany({
    where: { threadId: thread.id, userId: run.userId, kind: "reply" },
  });
  await open(deps, target, "reply", last.id);
  return { need: "reply" };
}
