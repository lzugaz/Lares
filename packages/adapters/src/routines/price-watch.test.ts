import { PRICE_WATCH_MIN_MINUTES, RoutineWatchSchema } from "@lares/contracts";
import { describe, expect, it, vi } from "vitest";
import { pagePrice, robotsAllows } from "./price-page.js";
import { comparePrice } from "./price-watch.js";
import type { RoutineWatchDeps, RoutineWatchTarget } from "./routine-watch.js";
import { checkRoutineWatch, RoutineWatchError } from "./routine-watch.js";
import { RoutineWatchToolFailure } from "./routine-watch-errors.js";

const ldJson = (data: unknown) =>
  `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
const product = (price: unknown, currency = "USD") => ({
  "@type": "Product",
  offers: { "@type": "Offer", price, priceCurrency: currency },
});

describe("pagePrice", () => {
  it.each([
    ["JSON-LD", ldJson(product("1,299.00")), 1299],
    ["JSON-LD in a graph", ldJson({ "@graph": [product(42.5)] }), 42.5],
    [
      "a product sold in variants",
      ldJson({
        "@type": "ProductGroup",
        name: "Knife",
        hasVariant: [product("49.99"), product(49.99)],
      }),
      49.99,
    ],
    [
      "a listed price specification",
      ldJson({
        "@type": "http://schema.org/Product",
        offers: { priceSpecification: [{ price: "8.50", priceCurrency: "USD" }] },
      }),
      8.5,
    ],
    [
      "one product beside related ones",
      ldJson({ ...product("10"), isRelatedTo: [product("99")] }),
      10,
    ],
    [
      "meta tags",
      '<meta property="product:price:amount" content="9.99"><meta content="USD" property="product:price:currency">',
      9.99,
    ],
    [
      "microdata",
      '<span itemprop="priceCurrency" content="USD"></span><b itemprop="price" content="12">$12</b>',
      12,
    ],
  ])("reads %s", (_case, html, amount) => {
    expect(pagePrice(html)).toEqual({ amount, currency: "USD" });
  });

  it.each([
    ["no structured price", "<h1>Only $5.00 today</h1>"],
    ["two different offers", ldJson([product("10"), product("12")])],
    [
      "a price range",
      ldJson({
        "@type": "Product",
        offers: { "@type": "AggregateOffer", lowPrice: 1, highPrice: 2, priceCurrency: "USD" },
      }),
    ],
    ["an ambiguous separator", ldJson(product("1,299"))],
    [
      "two products",
      ldJson([
        { ...product("10"), name: "A" },
        { ...product("10"), name: "B" },
      ]),
    ],
    ["a price without a currency", ldJson(product("10", ""))],
    ["a price only in a comment", `<!-- ${ldJson(product("10"))} -->`],
    [
      "broken JSON-LD beside a good one",
      `${ldJson(product("10"))}<script type="application/ld+json">{</script>`,
    ],
  ])("does not guess from %s", (_case, html) => {
    expect(pagePrice(html)).toBeNull();
  });
});

it("follows the robots.txt rules of its group", () => {
  const robots = "User-agent: *\nDisallow: /p/\nAllow: /p/open\n\nUser-agent: other\nDisallow: /";
  expect(robotsAllows(robots, "/p/1")).toBe(false);
  expect(robotsAllows(robots, "/p/open")).toBe(true);
  expect(robotsAllows(robots, "/q")).toBe(true);
  expect(robotsAllows("User-agent: Lares\nDisallow: /*.php$", "/a.php")).toBe(false);
  expect(robotsAllows("User-agent: Lares\nDisallow: /*.php$", "/a.php?x=1")).toBe(true);
});

describe("comparePrice", () => {
  const now = new Date("2026-03-01T00:00:00Z");
  const url = "https://shop.example.com/p";
  const at = (amount: number, previous?: ReturnType<typeof comparePrice>, target?: number) =>
    comparePrice(previous?.state.price, { amount, currency: "USD" }, target, url, now);

  it("runs on a drop, not on a rise or the first reading", () => {
    const first = at(100);
    expect(first).toMatchObject({ changed: false, state: { outcome: "baseline" } });
    const rise = at(120, first);
    expect(rise.changed).toBe(false);
    const drop = at(90, rise);
    expect(drop.changed).toBe(true);
    expect(drop.state.detail).toContain("down from 120 USD");
    expect(drop.state.price?.history.map((entry) => entry.amount)).toEqual([100, 120, 90]);
  });

  it("tells a met target once", () => {
    const first = at(80, undefined, 85);
    expect(first.changed).toBe(true);
    expect(at(80, first, 85).changed).toBe(false);
    expect(at(80, first, 90).changed).toBe(true);
  });

  it("never compares two currencies", () => {
    expect(() =>
      comparePrice(at(10).state.price, { amount: 1, currency: "EUR" }, undefined, url, now),
    ).toThrow(RoutineWatchError);
  });
});

describe("a price watch", () => {
  const routine: RoutineWatchTarget = {
    id: "routine-1",
    spaceId: "space-1",
    userId: "user-1",
    botId: "bot-1",
    watch: { kind: "price", url: "https://shop.example.com/p" },
    watchState: null,
  };
  const check = (pages: Record<string, () => Response>) => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async (input) =>
        pages[new URL(String(input)).pathname]?.() ?? new Response("", { status: 404 }),
    );
    const resolveHostname = async () => [{ address: "203.0.113.10", family: 4 as const }];
    const deps = { http: { fetch, resolveHostname } } as unknown as RoutineWatchDeps;
    return { result: checkRoutineWatch(deps, routine), fetch };
  };

  it("checks at most every six hours", () => {
    const watch = RoutineWatchSchema.parse({
      kind: "price",
      url: "https://a.example",
      everyMinutes: 5,
    });
    expect(watch.everyMinutes).toBe(PRICE_WATCH_MIN_MINUTES);
  });

  it("reads the price behind a redirect", async () => {
    const { result } = check({
      "/p": () => new Response(null, { status: 301, headers: { location: "/item" } }),
      "/item": () => new Response(ldJson(product("10.00"))),
    });
    await expect(result).resolves.toMatchObject({ state: { price: { amount: 10 } } });
  });

  it("never asks for a page robots.txt closes", async () => {
    const { result, fetch } = check({
      "/robots.txt": () => new Response("User-agent: *\nDisallow: /"),
    });
    await expect(result).rejects.toThrow("refuses automated access");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403])("stops for good when the site answers %s", async (status) => {
    const { result } = check({ "/p": () => new Response("", { status }) });
    await expect(result).rejects.toThrow("refuses automated access");
    await result.catch((error) => expect(error).not.toBeInstanceOf(RoutineWatchToolFailure));
  });

  it.each([429, 503])("gives a %s answer one more check", async (status) => {
    const { result } = check({ "/p": () => new Response("", { status }) });
    await expect(result).rejects.toBeInstanceOf(RoutineWatchToolFailure);
  });

  it("reports a page with no clear price", async () => {
    const { result } = check({ "/p": () => new Response("<p>$5</p>") });
    await expect(result).rejects.toThrow("does not state one clear price");
  });
});
