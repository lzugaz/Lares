import type { JobPublisher } from "@lares/adapter-kit";
import type { PrismaClient } from "@lares/db";
import { STRATEGIC_INITIATIVE_NONCE_PREFIX } from "@lares/db";
import { bestEffort, getLogger } from "@lares/logging";
import { modelCreditBillingEnabled } from "../runs/turn/run-model.js";
import { reconcileRequestPatterns } from "./patterns/request-pattern-suggestions.js";
import { pendingFollowUps, reconcileUnaskedMessages } from "./write-first.js";

const DAY_MS = 24 * 60 * 60 * 1000;
// Nobody has touched it for two weeks, so it stops counting as open.
const PARK_SCRATCHPAD_ITEM_MS = 14 * DAY_MS;
// Reads, the bot's own notes and the question card: nothing that acts for the person.
const STRATEGIC_INITIATIVE_SAFE_TOOL_NAMES = new Set([
  "ask_user",
  "web_search",
  "web_fetch",
  "search_history",
  "read_history",
  "recall_memory",
  "scratchpad_list",
  "scratchpad_update",
  "scratchpad_complete",
]);

/**
 * Parks open work nobody has touched for two weeks, so the list holds what is still live.
 * Its own pass, because a busy or waiting bot is skipped by the check-in. Work a pending
 * follow-up covers stays open.
 */
export async function parkForgottenOpenWork(deps: {
  prisma: PrismaClient;
  now: Date;
  pageSize: number;
}): Promise<number> {
  const forgotten = {
    status: "open",
    updatedAt: { lte: new Date(deps.now.getTime() - PARK_SCRATCHPAD_ITEM_MS) },
  };
  const tidied = {
    archivedAt: null,
    dailyCheckIns: true,
    space: { deletingAt: null, pausedAt: null },
  };
  let parked = 0;
  let cursor: string | undefined;
  for (;;) {
    const bots = await deps.prisma.bot.findMany({
      where: {
        ...tidied,
        scratchpadItems: { some: forgotten },
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      select: {
        id: true,
        routines: { where: pendingFollowUps(deps.now), select: { id: true } },
      },
      orderBy: { id: "asc" },
      take: deps.pageSize,
    });
    if (bots.length === 0) return parked;
    cursor = bots[bots.length - 1]!.id;
    for (const bot of bots) {
      // The age, coverage and the bot's settings are part of the write, so an item touched or a
      // bot switched off since the read is left alone.
      const { count } = await deps.prisma.scratchpadItem.updateMany({
        where: {
          botId: bot.id,
          bot: tidied,
          ...forgotten,
          ...(bot.routines.length
            ? { NOT: bot.routines.map((routine) => ({ notes: { contains: routine.id } })) }
            : {}),
        },
        data: { status: "parked" },
      });
      if (count > 0) getLogger().info("open_work.parked", { "bot.id": bot.id, count });
      parked += count;
    }
  }
}

/** Hourly cadence for the elected reconciler, including bots skipped by the sweep. */
export function createStrategicInitiativeReconciler(deps: {
  prisma: PrismaClient;
  jobs: JobPublisher;
  billingEnabled?: boolean;
  now?: () => Date;
}): () => Promise<void> {
  let lastRun: number | undefined;
  let sweeping = false;
  return async () => {
    const now = deps.now?.() ?? new Date();
    if (sweeping || (lastRun !== undefined && now.getTime() - lastRun < 60 * 60 * 1000)) return;
    sweeping = true;
    // Runs beside the reconciler pass so a large sweep never delays run recovery.
    void (async () => {
      // Parked first, so a check-in is never spent on work that has just been set aside.
      await bestEffort(
        "park forgotten open work",
        parkForgottenOpenWork({ prisma: deps.prisma, now, pageSize: 100 }),
      );
      const sweep = {
        prisma: deps.prisma,
        jobs: deps.jobs,
        billingEnabled: await modelCreditBillingEnabled(deps),
        now,
        pageSize: 100,
      };
      // First, being rarer and specific; both stay within the person's limits.
      await bestEffort("suggest routines for repeated requests", reconcileRequestPatterns(sweep));
      await reconcileUnaskedMessages(sweep);
    })()
      .then(
        () => {
          lastRun = now.getTime();
        },
        (error) => getLogger().error("strategic initiative sweep", error),
      )
      .finally(() => {
        sweeping = false;
      });
  };
}

export function isStrategicInitiativeRun(input: {
  trigger: string;
  clientNonce?: string | null;
}): boolean {
  if (input.trigger !== "routine") return false;
  const nonce = input.clientNonce?.trim();
  return Boolean(nonce?.startsWith(`${STRATEGIC_INITIATIVE_NONCE_PREFIX}:`));
}

/** Runs nobody asked for look things up and speak; they never act for the person. */
export function filterStrategicInitiativeTools<T extends { name: string }>(
  tools: readonly T[],
  input: { trigger: string; clientNonce: string | null | undefined },
): T[] {
  if (!isStrategicInitiativeRun(input)) return [...tools];
  return tools.filter((tool) => strategicInitiativeToolAllowed(tool.name, input));
}

/** Enforced at dispatch too: model tool declarations are not an authorization boundary. */
export function strategicInitiativeToolAllowed(
  name: string,
  run: { trigger: string; clientNonce?: string | null },
): boolean {
  return !isStrategicInitiativeRun(run) || STRATEGIC_INITIATIVE_SAFE_TOOL_NAMES.has(name);
}
