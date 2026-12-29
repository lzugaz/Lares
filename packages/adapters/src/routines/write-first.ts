import type { JobPublisher } from "@lares/adapter-kit";
import type { CheckInLevel } from "@lares/contracts";
import { checkInLevelOf, ScratchpadStepsSchema } from "@lares/contracts";
import {
  computerUsingRuns,
  ONCE_ROUTINE_CRON,
  WAITING_ON_USER_RUN_STATUSES,
  WORKING_RUN_STATUSES,
} from "@lares/core";
import type { Prisma, PrismaClient } from "@lares/db";
import { memberHasModelAccess, STRATEGIC_INITIATIVE_NONCE_PREFIX } from "@lares/db";
import { wakeRun } from "../runs/wakeups/wake-run.js";
import {
  initiativePrompt,
  jobQuestionPrompt,
  writeFirstPrompt,
} from "./strategic-initiative.prompt.js";
import { chatIsDue } from "./unasked-pace.js";
import type { PersonState, UnaskedChat } from "./unasked-runs.js";
import { queueUnaskedRun, reachablePerson } from "./unasked-runs.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// Someone who has not written for this long is not using it, and ideas would be noise and spend.
// The same holds for one bot among several.
const IN_USE_MS = 14 * DAY_MS;
// Ideas need something to go on.
const SETTLED_AFTER_MS = DAY_MS;
const QUIET_CHAT_MS = 3 * HOUR_MS;
// An older unanswered question was ignored, and no longer holds the chat.
const QUESTION_HOLDS_MS = DAY_MS;
const STALE_SCRATCHPAD_ITEM_MS = 12 * HOUR_MS;
const MAX_ITEMS_IN_PROMPT = 5;
const MAX_STALE_ITEMS_SCANNED = 50;

/** A follow-up covers its item until it fires and for a day after, like a check-in. */
export function pendingFollowUps(now: Date): Prisma.RoutineWhereInput {
  return {
    crons: { has: ONCE_ROUTINE_CRON },
    OR: [{ active: true }, { lastRunAt: { gt: new Date(now.getTime() - DAY_MS) } }],
  };
}

/** A bot that may write first now: wanted, shared, not busy and not waiting on a fresh question. */
function freeBot(now: Date): Prisma.BotWhereInput {
  return {
    archivedAt: null,
    dailyCheckIns: true,
    // Only a shared chat: a private bot has none to post in, and a member's private notes never
    // reach it.
    conversationMode: "shared",
    space: { deletingAt: null, pausedAt: null },
    runs: {
      none: {
        OR: [
          // A background helper leaves its bot free.
          { status: { in: [...WORKING_RUN_STATUSES] }, ...computerUsingRuns() },
          {
            status: { in: [...WAITING_ON_USER_RUN_STATUSES] },
            createdAt: { gt: new Date(now.getTime() - QUESTION_HOLDS_MS) },
          },
        ],
      },
    },
  };
}

function botSelect(now: Date) {
  const stale = new Date(now.getTime() - STALE_SCRATCHPAD_ITEM_MS);
  return {
    id: true,
    spaceId: true,
    userId: true,
    description: true,
    instructions: true,
    createdAt: true,
    checkInLevel: true,
    thread: { select: { id: true } },
    space: { select: { memberships: { select: { userId: true }, take: 2 } } },
    scratchpadItems: {
      where: { memberUserId: null, status: "open", updatedAt: { lte: stale } },
      select: { id: true, title: true, notes: true, steps: true, updatedAt: true },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: MAX_STALE_ITEMS_SCANNED,
    },
    routines: { where: pendingFollowUps(now), select: { id: true } },
  } satisfies Prisma.BotSelect;
}

type SweptBot = Prisma.BotGetPayload<{ select: ReturnType<typeof botSelect> }>;

/** A chat one bot could write in, its own or a group it speaks for. */
type Chat = UnaskedChat & {
  bot: SweptBot;
  assistant: boolean;
  group: boolean;
  level: CheckInLevel;
  lastTryAt: number;
};

/** What a due chat would be asked, or null when the bot has nothing to go on. */
async function promptFor(
  prisma: PrismaClient,
  chat: Chat,
  person: PersonState,
  now: Date,
): Promise<{ prompt: string; once?: string } | null> {
  const { bot } = chat;
  const items = chat.group
    ? []
    : bot.scratchpadItems
        .filter((item) => !bot.routines.some((routine) => item.notes.includes(routine.id)))
        .slice(0, MAX_ITEMS_IN_PROMPT)
        .map((item) => ({ ...item, steps: ScratchpadStepsSchema.catch([]).parse(item.steps) }));
  if (items.length) return { prompt: initiativePrompt({ scratchpadItems: items }) };

  // Ideas come from what the bot knows about one person, so only a chat that person alone reads,
  // and only while they are around.
  const since = now.getTime() - IN_USE_MS;
  const readers = bot.space.memberships;
  const around = [...person.lastWroteAt.values()].some((at) => at.getTime() > since);
  if (readers.length !== 1 || !around) return null;
  if (bot.createdAt.getTime() > now.getTime() - SETTLED_AFTER_MS) return null;
  const chattedRecently = (person.lastWroteAt.get(chat.threadId)?.getTime() ?? 0) > since;
  const isNew = bot.createdAt.getTime() > since;
  if (chat.group) return chattedRecently ? { prompt: writeFirstPrompt({ group: true }) } : null;
  if (chat.assistant) return { prompt: writeFirstPrompt({ group: false }) };

  const hasJob = [bot.description, bot.instructions].some((text) => text.trim());
  if (hasJob || person.lastWroteAt.has(chat.threadId)) {
    return chattedRecently || isNew ? { prompt: writeFirstPrompt({ group: false }) } : null;
  }
  // Never given a job: ask once, unless the creation intro already did.
  if (!isNew) return null;
  const asked = await prisma.run.findFirst({
    where: {
      botId: bot.id,
      OR: [
        { trigger: "created" },
        { clientNonce: `${STRATEGIC_INITIATIVE_NONCE_PREFIX}:job:${bot.id}` },
      ],
    },
    select: { id: true },
  });
  return asked
    ? null
    : { prompt: jobQuestionPrompt(), once: `${STRATEGIC_INITIATIVE_NONCE_PREFIX}:job:${bot.id}` };
}

/** The person's chats that could be written in: each bot's own, and each group's one voice. */
async function chatsOf(prisma: PrismaClient, userId: string, now: Date): Promise<Chat[]> {
  const [assistant, bots, groups] = await Promise.all([
    prisma.accountAssistant.findUnique({ where: { userId }, select: { botId: true } }),
    prisma.bot.findMany({
      where: { userId, ...freeBot(now) },
      select: botSelect(now),
      orderBy: { id: "asc" },
    }),
    prisma.chatGroup.findMany({
      where: { userId, archivedAt: null, thread: { isNot: null } },
      select: {
        spaceId: true,
        thread: { select: { id: true } },
        members: { select: { botId: true }, orderBy: [{ createdAt: "asc" }, { botId: "asc" }] },
      },
      orderBy: { id: "asc" },
    }),
  ]);
  const chat = (bot: SweptBot, threadId: string, group: boolean): Chat => ({
    bot,
    botId: bot.id,
    spaceId: bot.spaceId,
    userId,
    threadId,
    group,
    assistant: !group && assistant?.botId === bot.id,
    level: checkInLevelOf(bot.checkInLevel),
    lastTryAt: 0,
  });
  const chats = bots.flatMap((bot) => (bot.thread ? [chat(bot, bot.thread.id, false)] : []));
  const byId = new Map(bots.map((bot) => [bot.id, bot]));
  for (const group of groups) {
    const members = group.members.flatMap(({ botId }) => byId.get(botId) ?? []);
    if (!group.thread || !members.length) continue;
    // A group has no lead, so the member that spoke last speaks first.
    const spoke = await prisma.message.findFirst({
      where: { threadId: group.thread.id, botId: { in: members.map((bot) => bot.id) } },
      select: { botId: true },
      orderBy: { seq: "desc" },
    });
    const speaker = byId.get(spoke?.botId ?? "") ?? members[0]!;
    if (speaker.spaceId === group.spaceId) chats.push(chat(speaker, group.thread.id, true));
  }
  return chats;
}

/** At most one turn for this person: the first due chat that has something to go on. */
async function writeToPerson(
  deps: { prisma: PrismaClient; jobs: JobPublisher; now: Date; billingEnabled?: boolean },
  userId: string,
): Promise<boolean> {
  const { prisma, now } = deps;
  const person = await reachablePerson(prisma, userId, now);
  if (!person) return false;
  const due = (await chatsOf(prisma, userId, now)).flatMap((chat) => {
    const history = person.history.filter((one) => one.threadId === chat.threadId);
    const lastWroteAt = person.lastWroteAt.get(chat.threadId);
    if ((lastWroteAt?.getTime() ?? 0) > now.getTime() - QUIET_CHAT_MS) return [];
    if (!chatIsDue(history, { ...chat, lastWroteAt }, now)) return [];
    return [{ ...chat, lastTryAt: history[0]?.createdAt.getTime() ?? 0 }];
  });
  // The assistant goes first once a day; otherwise whoever has waited longest.
  const assistantWaiting = (chat: Chat) =>
    chat.assistant && chat.lastTryAt < now.getTime() - 20 * HOUR_MS;
  due.sort(
    (a, b) =>
      Number(assistantWaiting(b)) - Number(assistantWaiting(a)) ||
      a.lastTryAt - b.lastTryAt ||
      Number(b.assistant) - Number(a.assistant),
  );
  for (const chat of due) {
    const turn = await promptFor(prisma, chat, person, now);
    if (!turn) continue;
    // The bot's person pays: a guest's run is decided by their own plan, not the space's.
    if (deps.billingEnabled && !(await memberHasModelAccess(prisma, chat))) continue;
    const runId = await queueUnaskedRun(deps, chat, {
      eligible: freeBot(now),
      nonce:
        turn.once ??
        `${STRATEGIC_INITIATIVE_NONCE_PREFIX}:${chat.threadId}:${Math.floor(now.getTime() / HOUR_MS)}`,
      prompt: turn.prompt,
    });
    if (!runId) continue;
    await wakeRun(deps.jobs, runId);
    return true;
  }
  return false;
}

/**
 * Gives each person at most one chance per sweep to hear from one of their bots unasked. The
 * run is a routine-trigger turn so it may choose `NO_RESPONSE`, and it may look things up and
 * ask, never act.
 */
export async function reconcileUnaskedMessages(deps: {
  prisma: PrismaClient;
  jobs: JobPublisher;
  now: Date;
  pageSize: number;
  billingEnabled?: boolean;
}): Promise<number> {
  let queued = 0;
  let cursor: string | undefined;
  for (;;) {
    const people = await deps.prisma.bot.groupBy({
      by: ["userId"],
      where: { ...freeBot(deps.now), ...(cursor ? { userId: { gt: cursor } } : {}) },
      orderBy: { userId: "asc" },
      take: deps.pageSize,
    });
    if (people.length === 0) return queued;
    cursor = people[people.length - 1]!.userId;
    for (const { userId } of people) {
      if (await writeToPerson(deps, userId)) queued += 1;
    }
  }
}
