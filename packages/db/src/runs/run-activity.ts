import type { RealtimeFanout } from "@lares/adapter-kit";
import type { PrismaClient } from "../database/client.js";
import { runAsSystem } from "../database/row-security.js";
import { RUN_ACTIVITY_TOPIC } from "../spaces/space-changes.js";
import { ChangeLatch } from "../threads/event-stream.js";

/** Also the stream's heartbeat, and catches a run change that published no signal. */
const RECHECK_MS = 25_000;
/** A run can wait this long to start before it stops counting, so a stuck one cannot hold on. */
const QUEUED_LIMIT_MS = 15 * 60_000;
/** A retry due this soon is still work in progress. */
const RETRY_SOON_MS = 5 * 60_000;

/** Whether a bot is working now. A run waiting on the user is not. */
async function anyRunWorking(prisma: PrismaClient, now = new Date()): Promise<boolean> {
  const run = await runAsSystem("check whether any bot is working", () =>
    prisma.run.findFirst({
      where: {
        OR: [
          { status: { in: ["leased", "running"] } },
          {
            status: "queued",
            updatedAt: { gt: new Date(now.getTime() - QUEUED_LIMIT_MS) },
            OR: [{ wakeAt: null }, { wakeAt: { lte: new Date(now.getTime() + RETRY_SOON_MS) } }],
            thread: { runs: { none: { status: "waiting_takeover" } } },
          },
        ],
      },
      select: { id: true },
    }),
  );
  return run !== null;
}

/** Yields whether a bot is working, at once and again after each run change. */
export async function* followRunActivity(
  prisma: PrismaClient,
  realtime: RealtimeFanout,
  signal: AbortSignal,
): AsyncGenerator<boolean> {
  const latch = new ChangeLatch();
  const unsubscribe = await realtime.subscribe(RUN_ACTIVITY_TOPIC, () => latch.notify());
  try {
    while (!signal.aborted) {
      const seen = latch.generation;
      yield await anyRunWorking(prisma);
      await latch.waitForChange(seen, RECHECK_MS, signal);
    }
  } finally {
    await unsubscribe();
  }
}
