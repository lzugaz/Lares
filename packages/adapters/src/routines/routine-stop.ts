import type { JobPublisher, SandboxProvider } from "@lares/adapter-kit";
import { routineJobKey } from "@lares/adapter-kit";
import { ACTIVE_RUN_STATUSES, BACKGROUND_HELPER_TRIGGER, ONCE_ROUTINE_CRON } from "@lares/core";
import type { Prisma, PrismaClient, ThreadEvents } from "@lares/db";
import { STRATEGIC_INITIATIVE_NONCE_PREFIX } from "@lares/db";
import { stopThreadRuns } from "../runs/lifecycle/run-stop.js";

type StopWorkDeps = {
  prisma: PrismaClient;
  events: Pick<ThreadEvents, "notify" | "publishSpaceChange">;
  /** Kills commands a stopped run left going; without it they end with the run's lease. */
  sandbox?: SandboxProvider;
};

const unfinishedSelect = {
  id: true,
  botId: true,
  userId: true,
  threadId: true,
  sourceMessage: { select: { threadId: true } },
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

/**
 * Stops everything a routine still has queued, going or waiting for an answer, with the
 * background helpers those runs started. Call it after the routine is off, so no new run can be
 * claimed behind it. `keepRunId` spares the run that is switching its own routine off.
 */
export async function stopRoutineRuns(
  deps: StopWorkDeps,
  routine: { id: string; spaceId: string },
  options: { keepRunId?: string } = {},
): Promise<void> {
  const unfinished: Prisma.RunWhereInput = {
    spaceId: routine.spaceId,
    status: { in: [...ACTIVE_RUN_STATUSES] },
    ...(options.keepRunId ? { id: { not: options.keepRunId } } : {}),
  };
  const own = await deps.prisma.run.findMany({
    where: { ...unfinished, routineId: routine.id },
    select: unfinishedSelect,
  });
  // A helper outlives the run that started it, so it is found by that run's routine.
  const helpers = await deps.prisma.run.findMany({
    where: { ...unfinished, trigger: BACKGROUND_HELPER_TRIGGER, delegatedFromRunId: { not: null } },
    select: { ...unfinishedSelect, delegatedFromRunId: true },
  });
  const parents = helpers.length
    ? await deps.prisma.run.findMany({
        where: {
          id: { in: helpers.flatMap((run) => run.delegatedFromRunId ?? []) },
          routineId: routine.id,
        },
        select: { id: true },
      })
    : [];
  const started = new Set(parents.map((run) => run.id));
  await stopRuns(
    deps,
    routine.spaceId,
    [...own, ...helpers.filter((run) => started.has(run.delegatedFromRunId ?? ""))],
    routine.id,
  );
}

/**
 * The bot stopped checking in: cancels a check-in already queued or going, and switches off the
 * one-time follow-ups it set itself, those an open-work item names. They stay listed, off.
 */
export async function stopBotCheckIns(
  deps: StopWorkDeps & { jobs: Pick<JobPublisher, "cancel"> },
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
