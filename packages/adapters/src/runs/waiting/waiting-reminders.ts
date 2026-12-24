import type { NotificationMessage, NotificationProvider, SecretStore } from "@lares/adapter-kit";
import type { WaitingNeed } from "@lares/contracts";
import { externalConversationAsksPath } from "@lares/contracts";
import { displayName, nextWaitingReminderAt, quietHoursEnd, truncatePlainText } from "@lares/core";
import type { PrismaClient, ThreadEvents, WaitingItem } from "@lares/db";
import { bestEffort, getLogger } from "@lares/logging";
import { alertOwnerNeeded } from "../../owner-contact/owner-contact.js";
import { deliverReminder } from "../lifecycle/run-notifications.js";
import type { WaitingState } from "./waiting-state.js";
import { removeWaitingItem, waitingState } from "./waiting-state.js";

/** Items this close to due join the message being sent, so one goes out instead of several. */
const COMBINE_AHEAD_MS = 5 * 60_000;
const DUE_BATCH = 200;
const MESSAGE_MAX_CHARS = 180;

interface WaitingReminderDeps {
  prisma: PrismaClient;
  events: ThreadEvents;
  notifications?: NotificationProvider;
  secretStore: SecretStore;
  /** Where the app is served, for the link a text or push opens. */
  webOrigin?: string;
  fetch?: typeof fetch;
}

const TITLES: Record<WaitingNeed, (bot: string, detail: string) => string> = {
  approval: (bot) => `${bot} is still waiting for your approval`,
  answer: (bot) => `${bot} is still waiting for your answer`,
  signin: (bot) => `${bot} is still waiting for you to sign in`,
  takeover: (bot) => `${bot} still needs you on the screen`,
  connect: (bot, app) => `${bot} still needs you to connect ${app}`,
  reply: (bot) => `${bot} is still waiting for your reply`,
  failure: (bot) => `${bot} failed and is waiting for you`,
};

const SHORT: Record<WaitingNeed, string> = {
  approval: "approval",
  answer: "a question",
  signin: "sign-in",
  takeover: "the screen",
  connect: "connect an app",
  reply: "a reply",
  failure: "a failure",
};

/** The exact spot in the app that answers this. */
export function waitingPath(state: WaitingState): string {
  if (state.externalConversationId && (state.need === "answer" || state.need === "approval")) {
    return externalConversationAsksPath(state.externalConversationId, state.item.spaceId);
  }
  const chat = state.groupId ? `/app/g/${state.groupId}` : `/app/${state.bot.id}`;
  return state.messageId ? `${chat}?m=${encodeURIComponent(state.messageId)}` : chat;
}

const botName = (state: WaitingState) => displayName(state.bot.name, "Bot");

/** One message for everything due: what is needed and by which bot, linked to the oldest. */
function waitingReminderMessage(states: readonly WaitingState[]): NotificationMessage {
  const [first] = states as [WaitingState, ...WaitingState[]];
  const single = states.length === 1;
  const kind =
    single && first.need === "takeover"
      ? "takeover"
      : states.every((state) => state.need === "failure")
        ? "failure"
        : "help";
  return {
    kind,
    title: single
      ? TITLES[first.need](botName(first), first.detail)
      : `${states.length} things are waiting for you`,
    body: truncatePlainText(
      single
        ? (first.need === "connect" ? "" : first.detail) || "Open it to continue."
        : states.map((state) => `${botName(state)}: ${SHORT[state.need]}`).join(", "),
      MESSAGE_MAX_CHARS,
    ),
    botId: first.bot.id,
    threadId: first.item.threadId,
  };
}

/** Takes one follow-up for this process; false when another already has, or it changed. */
async function claim(prisma: PrismaClient, state: WaitingState, now: Date): Promise<boolean> {
  const { item } = state;
  const due = item.nextReminderAt as Date;
  const claimed = await prisma.waitingItem.updateMany({
    where: {
      id: item.id,
      since: item.since,
      reminders: item.reminders,
      nextReminderAt: item.nextReminderAt,
    },
    data: {
      reminders: item.reminders + 1,
      nextReminderAt: nextWaitingReminderAt({
        since: item.since,
        sent: item.reminders + 1,
        now: due > now ? due : now,
        takeover: state.need === "takeover",
      }),
    },
  });
  return claimed.count === 1;
}

async function send(deps: WaitingReminderDeps, userId: string, states: WaitingState[]) {
  const [first] = states as [WaitingState, ...WaitingState[]];
  const loud = states.filter((state) => !state.muted);
  if (loud.length) {
    const target = loud[0]!;
    await deliverReminder(deps, {
      spaceId: target.item.spaceId,
      userId,
      message: waitingReminderMessage(loud),
      groupId: target.groupId,
      externalConversationId: target.externalConversationId,
      messageId: target.messageId,
      bot: target.groupId ? undefined : target.bot,
    });
  }
  // A text or call is its own opt-in, so a chat with its notifications off still counts. As at the
  // first notice, failures stay out of it, and only the title is sent: a text is not private.
  const asked = states.filter((state) => state.need !== "failure");
  if (!asked.length) return;
  const message = waitingReminderMessage(asked);
  await bestEffort(
    "owner phone reminder",
    alertOwnerNeeded(
      deps,
      userId,
      `${message.title}. Open Lares to answer.`,
      deps.webOrigin && new URL(waitingPath(asked[0] ?? first), deps.webOrigin).href,
    ),
  );
}

async function remindUser(deps: WaitingReminderDeps, userId: string, now: Date) {
  const user = await deps.prisma.user.findUnique({
    where: { id: userId },
    select: { timezone: true },
  });
  const quietUntil = quietHoursEnd(now, user?.timezone);
  if (quietUntil) {
    await deps.prisma.waitingItem.updateMany({
      where: { userId, nextReminderAt: { lte: now } },
      data: { nextReminderAt: quietUntil },
    });
    return;
  }
  const items: WaitingItem[] = await deps.prisma.waitingItem.findMany({
    where: { userId, nextReminderAt: { lte: new Date(now.getTime() + COMBINE_AHEAD_MS) } },
    orderBy: [{ since: "asc" }, { id: "asc" }],
  });
  const claimed: WaitingState[] = [];
  for (const item of items) {
    const due = (item.nextReminderAt as Date) <= now;
    const state = await waitingState(deps.prisma, item, now);
    if (!state) {
      await removeWaitingItem(deps.prisma, item);
    } else if (state.hold) {
      if (due) {
        await deps.prisma.waitingItem.updateMany({
          where: { id: item.id, since: item.since },
          data: { nextReminderAt: state.hold.until },
        });
      }
    } else if (await claim(deps.prisma, state, now)) {
      claimed.push(state);
    }
  }
  if (claimed.length) await send(deps, userId, claimed);
}

/**
 * Follows up on what people have not answered: a few times with growing gaps, then never again.
 * Every follow-up is claimed in the database before it is sent, so a restart or a second worker
 * cannot send it twice. Nothing here answers or approves anything.
 */
export async function sendWaitingReminders(deps: WaitingReminderDeps, now: Date): Promise<void> {
  const due = await deps.prisma.waitingItem.findMany({
    where: { nextReminderAt: { lte: now } },
    orderBy: [{ nextReminderAt: "asc" }, { id: "asc" }],
    take: DUE_BATCH,
    select: { userId: true },
  });
  for (const userId of new Set(due.map((item) => item.userId))) {
    await remindUser(deps, userId, now).catch((error) =>
      getLogger().error("waiting reminder", error),
    );
  }
}
