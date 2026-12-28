import { ACTIVE_RUN_STATUSES, botMessageContext } from "@lares/core";
import type { Prisma } from "@lares/db";
import { storedMessageBlocks } from "@lares/db";

/** Asks cap how deep help nests; this only bounds the walk up it, replies included. */
const MAX_WALK = 40;

type Reader = Pick<Prisma.TransactionClient, "run" | "message">;

/**
 * The bot work still going that a chat asked for, however many bots it passed through. An
 * answer coming back belongs to whoever asked, not to the bot that answered, so stopping a
 * helper's chat does not stop the asker's work on that answer.
 */
export async function helpRunsOf(prisma: Reader, input: { spaceId: string; threadId: string }) {
  const candidates = await prisma.run.findMany({
    where: {
      spaceId: input.spaceId,
      trigger: "bot_message",
      threadId: { not: input.threadId },
      status: { in: [...ACTIVE_RUN_STATUSES] },
    },
    select: runSelect,
  });
  const found: typeof candidates = [];
  for (const run of candidates) {
    if (await askedFrom(prisma, input, run)) found.push(run);
  }
  return found;
}

const runSelect = {
  id: true,
  taskId: true,
  botId: true,
  userId: true,
  spaceId: true,
  threadId: true,
  sourceMessage: { select: { id: true, blocks: true } },
} as const;

type Walked = { botId: string; sourceMessage: { id: string; blocks: unknown } | null };

function received(run: Walked) {
  return run.sourceMessage ? botMessageContext(storedMessageBlocks(run.sourceMessage)) : undefined;
}

/** The run that sent the bot message this one woke on. */
async function senderRun(prisma: Reader, spaceId: string, run: Walked) {
  const returnTo = received(run)?.returnToMessageId;
  if (!returnTo) return null;
  const sent = await prisma.message.findUnique({
    where: { id: returnTo },
    select: { runId: true },
  });
  return sent?.runId
    ? prisma.run.findFirst({ where: { id: sent.runId, spaceId }, select: runSelect })
    : null;
}

async function askedFrom(
  prisma: Reader,
  input: { spaceId: string; threadId: string },
  run: Walked,
): Promise<boolean> {
  let current = run;
  for (let step = 0; step < MAX_WALK; step++) {
    const intent = received(current)?.intent;
    let parent = await senderRun(prisma, input.spaceId, current);
    // A result or status from a bot this one had asked continues the asking run.
    if (
      parent &&
      (intent === "result" || intent === "status") &&
      received(parent)?.fromBotId === current.botId
    ) {
      parent = await senderRun(prisma, input.spaceId, parent);
    }
    if (!parent) return false;
    if (parent.threadId === input.threadId) return true;
    current = parent;
  }
  return false;
}
