import { nextWaitingReminderAt } from "@lares/core";
import type { Prisma, PrismaClient } from "../database/client.js";

export type WaitingItemKind = "run" | "card" | "reply" | "failure";

interface OpenWaitingItem {
  spaceId: string;
  userId: string;
  botId: string;
  threadId: string;
  kind: WaitingItemKind;
  /** The run for "run" and "failure", the message for "card" and "reply". */
  subjectId: string;
  takeover?: boolean;
  now?: Date;
}

/**
 * Records that a person has been asked for something, in the transaction that asks. Asking again
 * about the same run or message starts its follow-ups over.
 */
export async function openWaitingItem(
  client: Pick<Prisma.TransactionClient | PrismaClient, "waitingItem">,
  input: OpenWaitingItem,
): Promise<void> {
  const { takeover, now: at, ...item } = input;
  const since = at ?? new Date();
  const data = {
    ...item,
    since,
    reminders: 0,
    nextReminderAt: nextWaitingReminderAt({ since, sent: 0, now: since, takeover }),
  };
  await client.waitingItem.upsert({
    where: { kind_subjectId: { kind: item.kind, subjectId: item.subjectId } },
    create: data,
    update: data,
  });
}

/** A run that paused to ask, listed against the chat where the question is. */
export async function openRunWait(
  client: Pick<Prisma.TransactionClient | PrismaClient, "waitingItem">,
  run: {
    spaceId: string;
    userId: string;
    botId: string;
    runId: string;
    requestThreadId: string;
    takeover?: boolean;
  },
): Promise<void> {
  const { spaceId, userId, botId, runId, requestThreadId, takeover } = run;
  await openWaitingItem(client, {
    spaceId,
    userId,
    botId,
    threadId: requestThreadId,
    kind: "run",
    subjectId: runId,
    takeover,
  });
}
