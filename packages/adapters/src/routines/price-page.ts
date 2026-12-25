import { isAbandonedRequest } from "@lares/core";
import { getLogger } from "@lares/logging";
import { isEgressRefused } from "../network/network-address.js";
import type { ProductNode } from "../web/page-product.js";
import { collectProducts, productName, productOffers } from "../web/page-product.js";
import type { SafeWebFetchOptions } from "../web/web-ssrf.js";
import { decodeWebText, fetchSafeHttpRequest } from "../web/web-ssrf.js";
import { RoutineWatchError, RoutineWatchToolFailure } from "./routine-watch-errors.js";

const MAX_PAGE_BYTES = 3_000_000;
const MAX_ROBOTS_BYTES = 500_000;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 15_000;
/** The name a shop's robots.txt can address. */
const AGENT = "lares";

export type PriceHttp = Pick<SafeWebFetchOptions, "fetch" | "resolveHostname">;
export type PagePrice = { amount: number; currency: string };

const UNREADABLE = "The page does not state one clear price, so none was recorded.";
const REFUSED = "The site refuses automated access, so it was not asked again.";

export class PriceNotStated extends RoutineWatchError {}

async function get(http: PriceHttp | undefined, url: string, maxBytes: number) {
  try {
    return await fetchSafeHttpRequest(
      url,
      { method: "GET" },
      { ...http, allowedPorts: [443], timeoutMs: TIMEOUT_MS, maxBytes },
    );
  } catch (error) {
    // A transport error's message can carry the URL, so only fixed words leave.
    getLogger().warn("routine.price_check_failed", {
      "http.failure.kind": isEgressRefused(error)
        ? "destination_refused"
        : isAbandonedRequest(error)
          ? "timeout"
          : "transport",
    });
    if (isEgressRefused(error)) throw new RoutineWatchError("This address can't be checked.");
    throw new RoutineWatchToolFailure("The product page could not be reached.");
  }
}

/** Whether robots.txt lets us read `path`: the longest matching rule of our group, else `*`. */
export function robotsAllows(robots: string, path: string): boolean {
  const groups: Array<{ agents: string[]; rules: Array<{ allow: boolean; pattern: string }> }> = [];
  let open = false;
  for (const line of robots.split(/\r?\n/)) {
    const match = /^\s*([a-z-]+)\s*:\s*([^#]*?)\s*(?:#.*)?$/i.exec(line);
    if (!match) continue;
    const field = match[1]!.toLowerCase();
    const value = match[2]!;
    if (field === "user-agent") {
      if (!open) groups.push({ agents: [], rules: [] });
      open = true;
      groups.at(-1)!.agents.push(value.toLowerCase());
    } else if (field === "allow" || field === "disallow") {
      open = false;
      if (value) groups.at(-1)?.rules.push({ allow: field === "allow", pattern: value });
    }
  }
  const named = groups.filter((group) => group.agents.includes(AGENT));
  const rules = (named.length ? named : groups.filter((group) => group.agents.includes("*")))
    .flatMap((group) => group.rules)
    .filter((rule) => matches(rule.pattern, path))
    // Longest wins; Allow wins a tie.
    .sort((a, b) => b.pattern.length - a.pattern.length || Number(b.allow) - Number(a.allow));
  return rules[0]?.allow ?? true;
}

/** A robots.txt path pattern: `*` is any text and a final `$` the end. No regular expression. */
function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split("*");
  if (!path.startsWith(parts[0]!)) return false;
  let at = parts[0]!.length;
  for (const [index, part] of parts.entries()) {
    if (index === 0) continue;
    if (anchored && index === parts.length - 1)
      return path.length - part.length >= at && path.endsWith(part);
    const found = path.indexOf(part, at);
    if (found === -1) return false;
    at = found + part.length;
  }
  return !anchored || at === path.length;
}

async function assertRobotsAllow(http: PriceHttp | undefined, url: URL): Promise<void> {
  const response = await get(http, new URL("/robots.txt", url).href, MAX_ROBOTS_BYTES);
  if (response.status === 429 || response.status >= 500)
    throw new RoutineWatchToolFailure("The shop could not say whether the page may be read.");
  // No readable robots.txt states no rules; a refusal of the page itself shows on the page.
  if (response.status < 200 || response.status >= 300) return;
  if (!robotsAllows(new TextDecoder().decode(response.body), url.pathname + url.search))
    throw new RoutineWatchError(REFUSED);
}

/** The price a public product page states, following a few redirects, each checked like the first. */
export async function readPagePrice(
  http: PriceHttp | undefined,
  address: string,
): Promise<PagePrice> {
  let url = new URL(address);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (url.protocol !== "https:") throw new RoutineWatchError("This address can't be checked.");
    await assertRobotsAllow(http, url);
    const response = await get(http, url.href, MAX_PAGE_BYTES);
    const { status } = response;
    if (status >= 300 && status < 400) {
      const location = response.headers.get("location");
      if (!location) break;
      url = new URL(location, url);
      continue;
    }
    if (status === 429) throw new RoutineWatchToolFailure("The shop asked to be read less often.");
    if ([401, 403, 407, 451].includes(status)) throw new RoutineWatchError(REFUSED);
    if (status === 408 || status >= 500)
      throw new RoutineWatchToolFailure(`The product page answered with status ${status}.`);
    if (status < 200 || status >= 300)
      throw new RoutineWatchError(`The product page answered with status ${status}.`);
    if (response.truncated) throw new RoutineWatchError("The product page is too large to read.");
    const price = pagePrice(decodeWebText(response.body, response.headers.get("content-type")));
    if (!price) throw new PriceNotStated(UNREADABLE);
    return price;
  }
  throw new RoutineWatchError("The product page redirects too many times.");
}

// One pass, so a script inside a comment is not read and a comment inside a script is not cut.
const TOKEN =
  /<!--[\s\S]*?(?:-->|$)|<script\b([^>]*)>([\s\S]*?)<\/script\s*>|<(?!script\b)[a-z][^<>"']*(?:(?:"[^"]*"|'[^']*')[^<>"']*)*>/gi;
const ATTRIBUTE = /([^\s"'=<>/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/g;

function attributes(tag: string): Map<string, string> {
  return new Map(
    [...tag.matchAll(ATTRIBUTE)].map((match) => [
      match[1]!.toLowerCase(),
      match[2] ?? match[3] ?? match[4] ?? "",
    ]),
  );
}

/**
 * The one price a page's structured data states: its JSON-LD product offers, or without any, its
 * price meta tags or microdata. Null when there is none, one is unreadable or they disagree: a price
 * is never picked from several, or taken from the page's running text.
 */
export function pagePrice(html: string): PagePrice | null {
  const offers: Array<PagePrice | null> = [];
  const products: ProductNode[] = [];
  const tagged = new Map<string, Set<string>>();
  for (const [tag, script, body] of html.matchAll(TOKEN)) {
    if (tag.startsWith("<!--")) continue;
    if (script !== undefined) {
      if (attributes(script).get("type")?.toLowerCase() !== "application/ld+json") continue;
      try {
        collectProducts(JSON.parse(body!), products);
      } catch {
        offers.push(null);
      }
      continue;
    }
    const found = attributes(tag);
    const key = (
      found.get("property") ??
      found.get("itemprop") ??
      found.get("name")
    )?.toLowerCase();
    const value = found.get("content");
    if (key && value !== undefined) tagged.set(key, (tagged.get(key) ?? new Set()).add(value));
  }
  if (new Set(products.map(productName)).size > 1) return null;
  offers.push(...offerPrices(products));
  if (!offers.length) {
    const only = (...keys: string[]) => {
      const values = new Set(keys.flatMap((key) => [...(tagged.get(key) ?? [])]));
      return values.size === 1 ? [...values][0] : undefined;
    };
    offers.push(
      statedPrice(
        only("product:price:amount", "og:price:amount", "price"),
        only("product:price:currency", "og:price:currency", "pricecurrency"),
      ),
    );
  }
  const [first] = offers;
  return first &&
    offers.every((offer) => offer?.amount === first.amount && offer.currency === first.currency)
    ? first
    : null;
}

/** What each offer states. One that states no price at all, as a theme's stub does, says nothing. */
function offerPrices(products: ProductNode[]): Array<PagePrice | null> {
  return products.flatMap(productOffers).flatMap((offer) => {
    const specs = [offer.priceSpecification ?? []].flat() as Array<Record<string, unknown>>;
    // Several specifications are a list price, a sale price or a price per unit: not one price.
    const spec = specs.length === 1 ? specs[0] : undefined;
    const currency = offer.priceCurrency ?? spec?.priceCurrency;
    if (offer.lowPrice !== undefined || offer.highPrice !== undefined)
      return [offer.highPrice === offer.lowPrice ? statedPrice(offer.lowPrice, currency) : null];
    const price = offer.price ?? spec?.price;
    return price === undefined && !specs.length ? [] : [statedPrice(price, currency)];
  });
}

// schema.org writes a dot for decimals; "1,299" alone could mean either, so it is not read.
const AMOUNT = /^(?:\d+(?:\.\d{1,3})?|\d{1,3}(?:,\d{3})+\.\d{1,2})$/;

function statedPrice(price: unknown, currency: unknown): PagePrice | null {
  const text = typeof price === "number" ? String(price) : price;
  if (typeof text !== "string" || typeof currency !== "string") return null;
  if (!AMOUNT.test(text.trim()) || !/^[A-Za-z]{3}$/.test(currency.trim())) return null;
  const amount = Number(text.trim().replaceAll(",", ""));
  return amount > 0 && amount <= 1_000_000_000
    ? { amount, currency: currency.trim().toUpperCase() }
    : null;
}
