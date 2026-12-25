import type { PriceWatchReading } from "@lares/contracts";
import { parseLimitInput } from "@lares/core";
import { t } from "@lingui/core/macro";

/** A target the person typed, such as "1,299" or "12,50"; null for anything that is no amount. */
export function parseTargetPrice(text: string): number | null {
  const minor = parseLimitInput(text);
  return minor === null ? null : minor / 100;
}

export function formatPagePrice(amount: number, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

/** The price a watch last read, with the one before it, such as "$89, was $99". */
export function priceWatchText(price: PriceWatchReading, locale: string): string {
  const current = formatPagePrice(price.amount, price.currency, locale);
  const earlier = price.history.at(-2);
  if (!earlier) return current;
  const before = formatPagePrice(earlier.amount, price.currency, locale);
  return t`${current}, was ${before}`;
}
