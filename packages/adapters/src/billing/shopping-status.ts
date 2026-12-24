import type { PrismaClient } from "@lares/db";
import { assistantBotId, recentPayments, spendingStatus } from "@lares/db";
import { bestEffort } from "@lares/logging";
import { parseRoutineWatch, parseRoutineWatchState } from "../routines/routine-watch.js";

const PAYMENTS = 20;
const WATCHES = 30;

/** Whether the bot is this member's own assistant. A failed read only leaves the tool out. */
export async function isPersonalAssistant(
  prisma: PrismaClient,
  userId: string,
  bot: { id: string; userId: string },
) {
  if (bot.userId !== userId) return false;
  const assistant = await bestEffort(
    "read the account's assistant",
    assistantBotId(prisma, userId),
  );
  return assistant === bot.id;
}

/** Limits and payments are stored in the currency's minor unit. */
const money = (minor: number, currency: string) =>
  `${(minor / 100).toFixed(2)} ${currency.toUpperCase()}`;

/**
 * What the member running the assistant set as limits, what they approved paying, and their price
 * watches in this Space. It writes nothing.
 */
export async function shoppingStatus(
  prisma: PrismaClient,
  run: { userId: string; spaceId: string },
) {
  const [status, payments, routines] = await Promise.all([
    spendingStatus(prisma, run.userId),
    recentPayments(prisma, run.userId, PAYMENTS),
    prisma.routine.findMany({
      where: {
        userId: run.userId,
        spaceId: run.spaceId,
        watch: { path: ["kind"], equals: "price" },
      },
      orderBy: { createdAt: "desc" },
      take: WATCHES,
      select: { name: true, active: true, watch: true, watchState: true },
    }),
  ]);
  const { limit, perPurchase, spent } = status;
  return {
    per_purchase_limit: perPurchase && money(perPurchase.amount, perPurchase.currency),
    total_limit: limit && {
      amount: money(limit.amount, limit.currency),
      resets: limit.period,
      counted: money(spent, limit.currency),
      left: money(Math.max(limit.amount - spent, 0), limit.currency),
    },
    recent_payments: payments.map((payment) => ({
      date: payment.createdAt,
      shop: payment.site,
      amount: money(payment.amount, payment.currency),
      bot: payment.botName,
    })),
    price_watches: routines.map((routine) => {
      const watch = parseRoutineWatch(routine.watch);
      const price = parseRoutineWatchState(routine.watchState)?.price;
      return {
        name: routine.name,
        on: routine.active,
        url: watch?.url,
        target: watch?.target,
        currency: price?.currency,
        price: price?.amount ?? null,
        previous_price: price?.history.at(-2)?.amount ?? null,
      };
    }),
  };
}
