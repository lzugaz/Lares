import type { PriceWatchReading, RoutineWatch, RoutineWatchState } from "@lares/contracts";
import { PRICE_WATCH_HISTORY } from "@lares/contracts";
import type { PagePrice, PriceHttp } from "./price-page.js";
import { PriceNotStated, readPagePrice } from "./price-page.js";
import { RoutineWatchError, RoutineWatchToolFailure } from "./routine-watch-errors.js";

/**
 * Pure: what a new reading means. The routine runs when the price drops, or the first time it is at
 * or below the target. A rise is recorded quietly.
 */
export function comparePrice(
  previous: PriceWatchReading | undefined,
  read: PagePrice,
  target: number | undefined,
  url: string,
  now: Date,
): { changed: boolean; state: RoutineWatchState } {
  if (previous && previous.currency !== read.currency)
    throw new RoutineWatchError(
      `The page now states its price in ${read.currency}, not ${previous.currency}, so the two were not compared.`,
    );
  const money = (amount: number) => `${amount} ${read.currency}`;
  const dropped = previous !== undefined && read.amount < previous.amount;
  const met = target !== undefined && read.amount <= target;
  const reached = met && previous?.reported !== target;
  const changed = dropped || reached;
  const moved = previous?.amount !== read.amount;
  const history = moved
    ? [...(previous?.history ?? []), { amount: read.amount, at: now.toISOString() }].slice(
        -PRICE_WATCH_HISTORY,
      )
    : previous.history;
  const detail = changed
    ? [
        `The price is now ${money(read.amount)}${dropped ? `, down from ${money(previous.amount)}` : ""}.`,
        ...(reached ? [`That is at or below the target of ${money(target!)}.`] : []),
        `Product page: ${url}`,
      ].join("\n")
    : null;
  return {
    changed,
    state: {
      checkedAt: now.toISOString(),
      outcome: changed ? "changed" : previous ? "unchanged" : "baseline",
      fingerprint: `${read.currency}:${read.amount}`,
      detail,
      price: { ...read, history, ...(met ? { reported: target } : {}) },
    },
  };
}

export async function checkPriceWatch(
  http: PriceHttp | undefined,
  watch: RoutineWatch,
  previous: RoutineWatchState | null,
  now: Date,
) {
  const read = await readPagePrice(http, watch.url!).catch((error: unknown) => {
    // A page that stated its price before may only be sold out or changing, so it gets another try.
    if (error instanceof PriceNotStated && previous?.price)
      throw new RoutineWatchToolFailure(error.message);
    throw error;
  });
  return comparePrice(previous?.price, read, watch.target, watch.url!, now);
}
