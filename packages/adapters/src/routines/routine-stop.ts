import type { JobPublisher, SandboxProvider } from "@lares/adapter-kit";
import { routineJobKey } from "@lares/adapter-kit";
import { ACTIVE_RUN_STATUSES, ONCE_ROUTINE_CRON } from "@lares/core";
import type { Prisma, PrismaClient, ThreadEvents } from "@lares/db";
import { STRATEGIC_INITIATIVE_NONCE_PREFIX, storedMessageBlocks } from "@lares/db";
import { stopThreadRuns } from "../runs/lifecycle/run-stop.js";

type StopWorkDeps = {
  prisma: PrismaClient;
  events: Pick<ThreadEvents, "notify" | "publishSpaceChange">;
  jobs: Pick<JobPublisher, "cancel" | "enqueue">;
  /** Kills commands a stopped run left going; without it they end with the run's lease. */
  sandbox?: SandboxProvider;
};

// The message a run answers says which chat it belongs to and, for a bot message, who sent it.
const sourceMessageSelect = { select: { id: true, threadId: true, blocks: true } } as const;

const unfinishedSelect = {
  id: true,
  botId: true,
  userId: true,
  threadId: true,
  sourceMessage: sourceMessageSelect,
} as const;

type UnfinishedRun = Prisma.RunGetPayload<{ select: typeof unfinishedSelect }>;

/** Stops each run in the chat it answers to; a background helper answers to its card's chat. */
async function stopRuns(
  deps: StopWorkDeps,
  spaceId: string,
  runs: UnfinishedRun[],
  routineId?: string,
): Promise<void> {
  const chats = new Map<string, UnfinishedRun[]>();
  for (const run of runs) {
    const threadId = run.sourceMessage?.threadId ?? run.threadId;
    chats.set(threadId, [...(chats.get(threadId) ?? []), run]);
  }
  for (const [threadId, inChat] of chats) {
    const [first] = inChat;
    if (!first) continue;
    await stopThreadRuns(
      deps,
      { spaceId, userId: first.userId },
      { kind: "bot", botId: first.botId, threadId },
      { routineId, runIds: inChat.map((run) => run.id) },
    );
  }
}

const lineageSelect = {
  id: true,
  trigger: true,
  routineId: true,
  delegatedFromRunId: true,
  sourceMessage: sourceMessageSelect,
} as const;

type Lineage = Prisma.RunGetPayload<{ select: typeof lineageSelect }>;

/** Work handed on can be handed on again; past this a chain is not followed. */
const MAX_LINEAGE_DEPTH = 10;

/** The run that handed this one its work: it delegated it, or sent the bot message it answers. */
async function parentRunId(prisma: PrismaClient, run: Lineage): Promise<string | null> {
  if (run.delegatedFromRunId) return run.delegatedFromRunId;
  if (run.trigger !== "bot_message" || !run.sourceMessage) return null;
  const blocks = storedMessageBlocks(run.sourceMessage);
  const received = blocks.find((block) => block.kind === "bot_message_received");
  if (!received?.returnToMessageId) return null;
  const sent = await prisma.message.findUnique({
    where: { id: received.returnToMessageId },
    select: { runId: true },
  });
  return sent?.runId ?? null;
}

/** The routine whose run this work came from, however many hand-offs ago. */
async function originRoutineId(prisma: PrismaClient, run: Lineage): Promise<string | null> {
  let current = run;
  for (let depth = 0; depth < MAX_LINEAGE_DEPTH; depth++) {
    if (current.routineId) return current.routineId;
    const id = await parentRunId(prisma, current);
    const parent = id
      ? await prisma.run.findUnique({ where: { id }, select: lineageSelect })
      : null;
    if (!parent) return null;
    current = parent;
  }
  return null;
}

/**
 * Who is behind a schedule a run is about to make. A routine run or check-in, or work handed on
 * from one, has nobody there asking; `routineId` is the routine the new schedule belongs under.
 */
export async function scheduleCreator(
  prisma: PrismaClient,
  runId: string,
): Promise<{ unattended: boolean; routineId: string | null }> {
  const run = await prisma.run.findUnique({ where: { id: runId }, select: lineageSelect });
  if (!run) return { unattended: false, routineId: null };
  const originId = await originRoutineId(prisma, run);
  const origin = originId
    ? await prisma.routine.findUnique({
        where: { id: originId },
        select: { createdByRoutineId: true },
      })
    : null;
  return {
    unattended: run.trigger === "routine" || originId !== null,
    routineId: origin?.createdByRoutineId ?? originId,
  };
}

/**
 * Stops everything a routine still has queued, going or waiting for an answer, the work those
 * runs handed on, and the schedules they made. Call it after the routine is off, so no new run
 * can be claimed behind it. `keepRunId` spares the run that is switching its own routine off.
 */
export async function stopRoutineRuns(
  deps: StopWorkDeps,
  routine: { id: string; spaceId: string },
  options: { keepRunId?: string; stopped?: Set<string> } = {},
): Promise<void> {
  const stopped = (options.stopped ?? new Set()).add(routine.id);
  const made = await deps.prisma.routine.findMany({
    where: { spaceId: routine.spaceId, createdByRoutineId: routine.id, active: true },
    select: { id: true },
  });
  for (const { id } of made) {
    if (stopped.has(id)) continue;
    await deps.prisma.routine.updateMany({
      where: { id, spaceId: routine.spaceId },
      data: { active: false, nextRunAt: null, resumeOnRestore: false },
    });
    await deps.jobs.cancel(routineJobKey(id));
    await stopRoutineRuns(deps, { id, spaceId: routine.spaceId }, { ...options, stopped });
  }
  if (made.length) await deps.events.publishSpaceChange?.(routine.spaceId, "routines");

  const unfinished: Prisma.RunWhereInput = {
    spaceId: routine.spaceId,
    status: { in: [...ACTIVE_RUN_STATUSES] },
    ...(options.keepRunId ? { id: { not: options.keepRunId } } : {}),
  };
  const own = await deps.prisma.run.findMany({
    where: { ...unfinished, routineId: routine.id },
    select: unfinishedSelect,
  });
  // Handed-on work outlives the run that started it, so it is found by where it came from.
  const handedOn = await deps.prisma.run.findMany({
    where: {
      ...unfinished,
      routineId: null,
      OR: [{ delegatedFromRunId: { not: null } }, { trigger: "bot_message" }],
    },
    select: { ...unfinishedSelect, ...lineageSelect },
  });
  const descendants: typeof handedOn = [];
  for (const run of handedOn) {
    if ((await originRoutineId(deps.prisma, run)) === routine.id) descendants.push(run);
  }
  await stopRuns(deps, routine.spaceId, own, routine.id);
  await stopRuns(deps, routine.spaceId, descendants);
}

/**
 * The bot stopped checking in: cancels a check-in already queued or going, and switches off the
 * one-time follow-ups it set itself, those an open-work item names. They stay listed, off.
 */
export async function stopBotCheckIns(
  deps: StopWorkDeps,
  bot: { id: string; spaceId: string },
  options: { keepRunId?: string } = {},
): Promise<void> {
  const scope = { botId: bot.id, spaceId: bot.spaceId };
  const pending = await deps.prisma.routine.findMany({
    where: { ...scope, active: true, crons: { has: ONCE_ROUTINE_CRON } },
    select: { id: true },
  });
  const items = pending.length
    ? await deps.prisma.scratchpadItem.findMany({ where: scope, select: { notes: true } })
    : [];
  const followUps = pending.filter(({ id }) => items.some((item) => item.notes.includes(id)));
  for (const { id } of followUps) {
    await deps.prisma.routine.updateMany({
      where: { ...scope, id },
      data: { active: false, nextRunAt: null },
    });
    await deps.jobs.cancel(routineJobKey(id));
    await stopRoutineRuns(deps, { id, spaceId: bot.spaceId }, options);
  }
  const checkIns = await deps.prisma.run.findMany({
    where: {
      ...scope,
      clientNonce: { startsWith: `${STRATEGIC_INITIATIVE_NONCE_PREFIX}:` },
      status: { in: [...ACTIVE_RUN_STATUSES] },
      ...(options.keepRunId ? { id: { not: options.keepRunId } } : {}),
    },
    select: unfinishedSelect,
  });
  await stopRuns(deps, bot.spaceId, checkIns);
  if (followUps.length) await deps.events.publishSpaceChange?.(bot.spaceId, "routines");
}
