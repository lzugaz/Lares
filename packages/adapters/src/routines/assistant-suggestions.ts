import type { JobPublisher } from "@lares/adapter-kit";
import type { CheckInLevel } from "@lares/contracts";
import { ACTIVE_RUN_STATUSES } from "@lares/core";
import type { Prisma, PrismaClient } from "@lares/db";
import { memberHasModelAccess, STRATEGIC_INITIATIVE_NONCE_PREFIX } from "@lares/db";
import { wakeRun } from "../runs/wakeups/wake-run.js";
import { assistantSuggestionPrompt } from "./strategic-initiative.prompt.js";
import { queueUnaskedRun, quietLongEnough, reachableNow } from "./unasked-runs.js";

const DAY_MS = 24 * 60 * 60 * 1000;
/** On "less" the assistant only follows up on work it already has. */
const SUGGESTION_INTERVAL_MS = { normal: 3 * DAY_MS, more: DAY_MS } satisfies Partial<
  Record<CheckInLevel, number>
>;
// Someone who has not written for this long is not using it, and ideas would be noise and spend.
const ACTIVE_WITHIN_MS = 14 * DAY_MS;
// Ideas need something to go on, and must not talk over a conversation.
const SETTLED_AFTER_MS = DAY_MS;
const QUIET_CHAT_MS = 3 * 60 * 60 * 1000;
const FAILED_BACKOFF_MS = 7 * DAY_MS;

function suggestionEligibility(now: Date): Prisma.BotWhereInput {
  return {
    archivedAt: null,
    dailyCheckIns: true,
    createdAt: { lte: new Date(now.getTime() - SETTLED_AFTER_MS) },
    thread: { isNot: null },
    // Ideas come from what the bot knows about one person, so only a chat that person alone reads.
    conversationMode: "shared",
    space: { deletingAt: null, pausedAt: null },
    OR: quietLongEnough(now, SUGGESTION_INTERVAL_MS),
    runs: {
      some: { trigger: "user", createdAt: { gt: new Date(now.getTime() - ACTIVE_WITHIN_MS) } },
      none: {
        OR: [
          { status: { in: [...ACTIVE_RUN_STATUSES] } },
          { trigger: "user", createdAt: { gt: new Date(now.getTime() - QUIET_CHAT_MS) } },
          {
            clientNonce: { startsWith: `${STRATEGIC_INITIATIVE_NONCE_PREFIX}:` },
            status: "failed",
            createdAt: { gt: new Date(now.getTime() - FAILED_BACKOFF_MS) },
          },
        ],
      },
    },
  };
}

/**
 * Gives each person's assistant a turn to offer something unasked, which it usually declines.
 * It rides the check-in's run, so it may look things up and ask, and cannot act.
 */
export async function reconcileAssistantSuggestions(deps: {
  prisma: PrismaClient;
  jobs: JobPublisher;
  now: Date;
  pageSize: number;
  billingEnabled?: boolean;
}): Promise<number> {
  const eligible = suggestionEligibility(deps.now);
  let queued = 0;
  let cursor: string | undefined;
  for (;;) {
    const assistants = await deps.prisma.accountAssistant.findMany({
      where: cursor ? { userId: { gt: cursor } } : {},
      select: { userId: true, botId: true },
      orderBy: { userId: "asc" },
      take: deps.pageSize,
    });
    if (assistants.length === 0) return queued;
    cursor = assistants[assistants.length - 1]!.userId;
    const owners = new Map(assistants.map((row) => [row.botId, row.userId]));
    const bots = await deps.prisma.bot.findMany({
      where: { id: { in: [...owners.keys()] }, ...eligible },
      select: {
        id: true,
        spaceId: true,
        userId: true,
        thread: { select: { id: true } },
        space: { select: { memberships: { select: { userId: true }, take: 2 } } },
      },
    });
    for (const bot of bots) {
      const readers = bot.space.memberships;
      if (owners.get(bot.id) !== bot.userId || readers.length !== 1) continue;
      if (!(await reachableNow(deps.prisma, bot, deps.now))) continue;
      if (deps.billingEnabled && !(await memberHasModelAccess(deps.prisma, bot))) continue;
      const runId = await queueUnaskedRun(deps, bot, {
        eligible,
        nonce: `${STRATEGIC_INITIATIVE_NONCE_PREFIX}:idea:${bot.id}:${Math.floor(deps.now.getTime() / DAY_MS)}`,
        prompt: assistantSuggestionPrompt(),
      });
      if (!runId) continue;
      queued += 1;
      await wakeRun(deps.jobs, runId);
    }
  }
}
