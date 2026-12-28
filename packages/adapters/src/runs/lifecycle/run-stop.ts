import type { JobPublisher, SandboxProvider } from "@lares/adapter-kit";
import type { Actor, MessageBlock } from "@lares/contracts";
import {
  ACTIVE_RUN_STATUSES,
  BACKGROUND_HELPER_TRIGGER,
  parseMessagingCommand,
  runStatusSources,
} from "@lares/core";
import type { Prisma, PrismaClient, ThreadEvents } from "@lares/db";
import {
  appendEventInTransaction,
  cancelRunsInTransaction,
  clearEndedRunState,
  conversationRunsWhere,
  createPendingSteeringRun,
  createThreadMessageInTransaction,
  discardAnsweredSteering,
  expireComputerExecutionLeases,
  keepUnreadFollowUps,
  liveMessagesWhere,
  liveRunsWhere,
  THREAD_LOCK_TRANSACTION_OPTIONS,
  transientRunEventsWhere,
} from "@lares/db";
import { getLogger } from "@lares/logging";
import { cancelComputerRunWork } from "../../computers/computer-idle.js";
import { screenLeaseIdForRun } from "../../computers/computer-lifecycle.js";
import { toComputerRef } from "../../computers/screens/computer-support.js";
import { wakeRun } from "../wakeups/wake-run.js";
import { helpRunsOf } from "./help-runs.js";

/** A bare "stop" or "stop now" with nothing attached: the owner's Stop, sent as text. */
export function isStopMessage(input: { text?: string; artifactIds?: string[] }) {
  return !input.artifactIds?.length && parseMessagingCommand(input.text ?? "") === "stop";
}

export const STOPPED_BY_MESSAGE_NOTE = "Stopped. Anything already done stays done.";

export function stoppedRoutineNote(routineName: string) {
  return `Stopped the routine "${routineName}".`;
}

/**
 * A helper card's message; these runs: the one selected in the routines list, or the work a
 * switched-off routine or check-in still has going (with a routine, a run of the chat itself
 * must be that routine's); or the work a Live session's spoken requests started.
 */
type StopScope =
  | string
  | { routineId?: string; runIds: string[]; keepFollowUps?: boolean }
  | { liveSessionId: string };

type StopTarget =
  | { kind: "bot"; botId: string; threadId: string }
  | { kind: "group"; memberBotIds: string[]; threadId: string };

const stopRunSelect = {
  id: true,
  taskId: true,
  botId: true,
  userId: true,
  spaceId: true,
  threadId: true,
  trigger: true,
  sourceMessageId: true,
  routineId: true,
  routine: { select: { name: true } },
} as const;

export async function stopThreadRuns(
  deps: {
    prisma: PrismaClient;
    sandbox?: SandboxProvider;
    events: Pick<ThreadEvents, "notify" | "publishSpaceChange">;
    jobs: Pick<JobPublisher, "enqueue">;
  },
  actor: Pick<Actor, "spaceId" | "userId">,
  target: StopTarget,
  scope?: StopScope,
) {
  const stop = await deps.prisma.$transaction(
    cancelThreadRuns(actor, target, undefined, scope),
    THREAD_LOCK_TRANSACTION_OPTIONS,
  );
  await finishThreadStop(deps, actor, target, stop);
  return stop;
}

/** Stops the other bots' work this chat asked for, each in its own chat. */
async function stopHelpRuns(
  deps: Parameters<typeof stopThreadRuns>[0],
  spaceId: string,
  threadId: string,
) {
  const tried = new Set<string>();
  // Again until nothing new: a helper may have asked on while it was being stopped.
  for (;;) {
    const runs = (await helpRunsOf(deps.prisma, { spaceId, threadId })).filter(
      (run) => !tried.has(run.id),
    );
    if (!runs.length) return;
    for (const run of runs) tried.add(run.id);
    for (const chat of new Set(runs.map((run) => run.threadId))) {
      const inChat = runs.filter((run) => run.threadId === chat);
      const [first] = inChat;
      if (!first) continue;
      await stopThreadRuns(
        deps,
        { spaceId, userId: first.userId },
        { kind: "bot", botId: first.botId, threadId: chat },
        { runIds: inChat.map((run) => run.id), keepFollowUps: true },
      );
    }
  }
}

/**
 * Stop's database half, run in the caller's transaction: cancels the thread's active runs, and
 * the background helpers it started, under the thread lock, and queues a run for any follow-up
 * those runs never read.
 * `note` says so in the chat when anything was cancelled. A scope limits Stop to the named
 * helper, routine run or Live session. Call finishThreadStop after commit, which also wakes the
 * continuations.
 */
export function cancelThreadRuns(
  actor: Pick<Actor, "spaceId">,
  target: StopTarget,
  note?: { botId: string },
  scope?: StopScope,
) {
  // Background helpers this chat started work in threads of their own.
  const helpers = {
    trigger: BACKGROUND_HELPER_TRIGGER,
    sourceMessage: { threadId: target.threadId },
  };
  const helperMessageId = typeof scope === "string" ? scope : undefined;
  const selected = typeof scope === "object" && "runIds" in scope ? scope : undefined;
  const liveSessionId =
    typeof scope === "object" && "liveSessionId" in scope ? scope.liveSessionId : undefined;
  const botIds = target.kind === "bot" ? [target.botId] : target.memberBotIds;
  const work = helperMessageId
    ? { ...helpers, sourceMessageId: helperMessageId }
    : selected
      ? {
          spaceId: actor.spaceId,
          id: { in: selected.runIds },
          OR: [
            {
              threadId: target.threadId,
              ...(selected.routineId ? { routineId: selected.routineId } : {}),
            },
            helpers,
          ],
        }
      : conversationRunsWhere(target.threadId);
  return async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${target.threadId} FOR UPDATE`;
    // Helpers and delegations a spoken request started are its work too.
    const live = liveSessionId
      ? {
          OR: [
            liveRunsWhere(liveSessionId),
            {
              delegatedFromRunId: {
                in: (
                  await tx.run.findMany({
                    where: { threadId: target.threadId, ...liveRunsWhere(liveSessionId) },
                    select: { id: true },
                  })
                ).map((run) => run.id),
              },
            },
          ],
        }
      : undefined;
    const where = {
      ...work,
      status: runStatusSources("cancelled"),
      ...(live ? { AND: [live] } : {}),
    };
    const stoppedAt = new Date();
    const cancelled = selected
      ? await cancelRunsInTransaction(
          tx,
          await tx.run.findMany({ where, select: stopRunSelect }),
          stoppedAt,
        )
      : await tx.run.updateManyAndReturn({
          where,
          data: { status: "cancelled", completedAt: stoppedAt },
          select: stopRunSelect,
        });
    const ids = cancelled.map((run) => run.id);
    if (!selected) await clearEndedRunState(tx, ids);
    // A bot stopped as someone's helper still answers what was typed to it meanwhile, unless
    // another run of that chat is already there to read it.
    const followUpsWaiting =
      (!scope ||
        (selected?.keepFollowUps === true &&
          !(await tx.run.findFirst({
            where: { threadId: target.threadId, status: { in: [...ACTIVE_RUN_STATUSES] } },
            select: { id: true },
          })))) &&
      (await keepUnreadFollowUps(tx, { threadId: target.threadId, botIds, stopped: cancelled }));
    if (liveSessionId) {
      // Spoken words still queued end with the session.
      await tx.steeringMessage.deleteMany({
        where: {
          botId: { in: botIds },
          message: { threadId: target.threadId, ...liveMessagesWhere(liveSessionId) },
        },
      });
      // Anything typed that had joined a cancelled run goes on in a run of its own.
      for (const runId of ids)
        await discardAnsweredSteering(tx, { threadId: target.threadId, runId });
      await tx.steeringMessage.updateMany({
        where: { runId: { in: ids } },
        data: { runId: null, claimedAt: null },
      });
    }
    // Snapshot teardown coordinates before commit. Once cancellation becomes
    // visible, a worker can release its lease immediately; a later lookup would
    // then miss the sandbox work this request must stop.
    const leases = ids.length
      ? await tx.computerExecutionLease.findMany({
          where: { runId: { in: ids } },
          select: { computerId: true, botId: true, runId: true, fence: true },
        })
      : [];
    const computers = leases.length
      ? await tx.computer.findMany({
          where: { id: { in: [...new Set(leases.map((lease) => lease.computerId))] } },
          select: { id: true, homeKey: true, kind: true, providerRef: true },
        })
      : [];
    // One terminal event per cancelled run, in the same commit as the status
    // flip and the progress purge below. Other clients learn the run ended, and
    // the fresh seq keeps max(seq) above every deleted progress row so a client
    // whose cursor pointed at one never discards later refreshes as stale.
    // Not for a helper in a thread of its own: in the chat it would read as the bot stopping,
    // and the helper's card update tells the chat instead.
    let eventSeq: number | null = null;
    for (const run of cancelled) {
      if (run.threadId !== target.threadId) continue;
      const event = await appendEventInTransaction(tx, {
        spaceId: actor.spaceId,
        threadId: target.threadId,
        botId: run.botId,
        type: "run.cancelled",
        runId: run.id,
        payload: {},
      });
      eventSeq = event.seq;
    }
    const named = (run: (typeof cancelled)[number]) =>
      run.trigger === "routine" && run.routine && run.routineId ? run.routine.name : undefined;
    const routineNotes = [
      ...new Map(
        cancelled.flatMap((run) => {
          const name = named(run);
          return name
            ? [[run.routineId, { botId: run.botId, text: stoppedRoutineNote(name) }] as const]
            : [];
        }),
      ).values(),
    ];
    const notes = [
      ...routineNotes,
      ...(note && cancelled.some((run) => !named(run))
        ? [{ botId: note.botId, text: STOPPED_BY_MESSAGE_NOTE }]
        : []),
    ];
    for (const { botId, text } of notes) {
      const blocks: MessageBlock[] = [{ kind: "meta", text }];
      const message = await createThreadMessageInTransaction(tx, {
        threadId: target.threadId,
        role: "system",
        blocks,
        botId,
      });
      const event = await appendEventInTransaction(tx, {
        spaceId: actor.spaceId,
        threadId: target.threadId,
        botId,
        type: "thread.message.created",
        payload: { messageId: message.id, role: "system", blocks },
      });
      eventSeq = event.seq;
    }
    const continuationRunIds: string[] = [];
    if (followUpsWaiting || liveSessionId) {
      for (const botId of botIds) {
        const runId = await createPendingSteeringRun(tx, {
          spaceId: actor.spaceId,
          threadId: target.threadId,
          botId,
        });
        if (runId) continuationRunIds.push(runId);
      }
    }
    if (ids.length) {
      await tx.event.deleteMany({
        where: {
          ...transientRunEventsWhere(),
          runId: { in: ids },
        },
      });
    }
    return {
      continuationRunIds,
      // Only a whole-chat Stop also stops the help the chat asked other bots for.
      stopHelp: !scope,
      runIds: ids,
      computers,
      leases,
      eventSeq,
      stoppedHelpers: cancelled.filter((run) => run.trigger === BACKGROUND_HELPER_TRIGGER),
    };
  };
}

/** Stop's after-commit half: wakes subscribers, settles stopped helpers' cards, and tears down the cancelled runs' computer work. */
export async function finishThreadStop(
  deps: {
    prisma: PrismaClient;
    sandbox?: SandboxProvider;
    events: Pick<ThreadEvents, "notify" | "publishSpaceChange">;
    jobs: Pick<JobPublisher, "enqueue">;
  },
  actor: Pick<Actor, "spaceId" | "userId">,
  target: { threadId: string },
  {
    runIds,
    computers,
    leases,
    eventSeq,
    stoppedHelpers,
    continuationRunIds,
    stopHelp,
  }: Awaited<ReturnType<ReturnType<typeof cancelThreadRuns>>>,
) {
  if (stopHelp) await stopHelpRuns(deps, actor.spaceId, target.threadId);
  for (const runId of continuationRunIds) await wakeRun(deps.jobs, runId);
  if (eventSeq !== null) {
    // The events are durable; subscribers refetch from their persisted cursor.
    await deps.events.notify(target.threadId, eventSeq);
  }
  if (runIds.length > 0) await deps.events.publishSpaceChange?.(actor.spaceId, "runs");
  for (const helper of stoppedHelpers) {
    // Imported late: the module reaches the tool definitions, which reach this one.
    const { returnHelperOutcome } = await import("../../tasks/background-helpers.js");
    await returnHelperOutcome(deps, helper, { status: "stopped", text: "" }).catch((error) => {
      getLogger().error("stopped helper card", error);
    });
  }
  // Keep the DB lease until after teardown so a replacement run cannot claim the
  // screen while we still need the cancelled run's screenLeaseId to release it.
  const computerById = new Map(computers.map((computer) => [computer.id, computer]));
  const teardownTargets: Array<{
    computer: (typeof computers)[number];
    botId: string;
    runId: string;
    lease: (typeof leases)[number];
  }> = [];
  const seenTargets = new Set<string>();
  for (const lease of leases) {
    const computer = computerById.get(lease.computerId);
    if (!computer) continue;
    const key = `${computer.id}:${lease.runId}`;
    if (seenTargets.has(key)) continue;
    seenTargets.add(key);
    teardownTargets.push({
      computer,
      botId: lease.botId,
      runId: lease.runId,
      lease,
    });
  }
  const { sandbox } = deps;
  await Promise.all(
    teardownTargets.map(async ({ computer, botId, runId, lease }) => {
      if (!sandbox || !computer.providerRef) return;
      const context = {
        operationId: "stop",
        traceId: "stop",
        spaceId: actor.spaceId,
        userId: actor.userId,
        botId,
        runId,
        screenLeaseId: screenLeaseIdForRun(lease, runId),
        cancelRunWork: true,
        signal: new AbortController().signal,
      };
      const ref = toComputerRef(computer);
      await cancelComputerRunWork(sandbox, ref, computer.id, runId, context);
      await sandbox.releaseScreen?.(ref, context).catch(() => undefined);
    }),
  );
  await expireComputerExecutionLeases(deps.prisma, { runId: { in: runIds } });
}
