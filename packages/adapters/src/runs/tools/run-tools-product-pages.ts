import type { WebPageProduct } from "@lares/adapter-kit";
import type { ProductInput } from "@lares/contracts";
import { deadlineSignal } from "@lares/core";
import { normalizedHttpUrl, urlSite } from "@lares/core/egress";
import { getLogger } from "@lares/logging";
import { MAX_FETCH_URL_LENGTH } from "../../approvals/approval-ask.js";
import type { RunContext } from "../assembly/run-context.js";
import { addressGiven } from "./run-tools-page-images.js";

/** All pages are read at once, and a slow shop only costs its own card the details. */
const PAGES_TIMEOUT_MS = 10_000;

const SEARCH_PARAMS = ["q", "s", "k", "query", "search", "keyword", "_nkw", "searchterm"];
const SEARCH_PAGE = /^(?:search|searchpage|sch|s)(?:\.\w+)?$/i;
const LISTING = /^(?:collections?|categor(?:y|ies)|departments?|browse)$/i;
const LOCALE = /^[a-z]{2}(?:[-_][a-z]{2})?$/i;

/** False for an address that plainly opens a store's home, a search or a category, not one item. */
export function linksToOnePage(href: string): boolean {
  // An address that is no link at all is dropped with the other unsafe ones.
  if (!URL.canParse(href)) return true;
  const { pathname, searchParams } = new URL(href);
  const path = pathname.split("/").filter(Boolean);
  if (path[0] && LOCALE.test(path[0])) path.shift();
  const last = path.at(-1);
  if (!last)
    return (
      searchParams.size > 0 &&
      ![...searchParams.keys()].some((key) => SEARCH_PARAMS.includes(key.toLowerCase()))
    );
  if (path[0] && SEARCH_PAGE.test(path[0])) return false;
  // "/collections/knives" lists; "/collections/knives/products/mac" is one item.
  return !SEARCH_PAGE.test(last) && !LISTING.test(last) && !LISTING.test(path.at(-2) ?? "");
}

/** The runs already asked once to look their links up. */
const sentBack = new WeakSet<object>();

/**
 * Items whose link this run never found or opened, which is how a guessed one looks. A photo means
 * the item came from somewhere, such as a shop's own tool. `ask` is true once in a run: after
 * that the cards show without these links.
 */
export async function unfoundLinks(
  ctx: RunContext,
  items: readonly ProductInput[],
): Promise<{ items: ProductInput[]; ask: boolean }> {
  const canLook = ctx.tools?.offered.some(({ name }) => name === "web_search");
  if (!canLook) return { items: [], ask: false };
  const checked = await Promise.all(
    items.map(async (item) => {
      const url = item.images?.length ? undefined : normalizedHttpUrl(item.href ?? "");
      const site = url ? urlSite(url) : undefined;
      return url && site && !(await addressGiven(ctx, url, site)) ? [item] : [];
    }),
  );
  const unfound = checked.flat();
  const ask = unfound.length > 0 && !sentBack.has(ctx.trust);
  if (ask) sentBack.add(ctx.trust);
  return { items: unfound, ask };
}

/**
 * Fills in the photo, price and rating a bot left out of a card from the product's own page. Only
 * an address the run may already fetch without asking is read, and nothing the page says goes back
 * to the bot except the formatted price.
 */
export async function withPageDetails(
  ctx: RunContext,
  items: readonly ProductInput[],
): Promise<ProductInput[]> {
  const web = ctx.providers.web;
  if (!web.product || !ctx.tools.offered.some((tool) => tool.name === "web_fetch"))
    return [...items];
  const signal = deadlineSignal(PAGES_TIMEOUT_MS, ctx.context.signal);
  const read = async (href: string): Promise<WebPageProduct | undefined> => {
    const url = normalizedHttpUrl(href);
    const site = url ? urlSite(url) : undefined;
    if (!url || !site || url.length > MAX_FETCH_URL_LENGTH) return undefined;
    if (!(await addressGiven(ctx, url, site))) return undefined;
    try {
      return await web.product!({ url, signal }, ctx.context);
    } catch (error) {
      ctx.context.signal.throwIfAborted();
      getLogger().info("show_products.page_unreadable", { error });
      return undefined;
    }
  };
  return Promise.all(
    items.map(async (item) => {
      if (!item.href || (item.images?.length && item.price)) return item;
      const page = await read(item.href);
      if (!page) return item;
      return {
        ...item,
        images: item.images?.length ? item.images : page.images,
        price: item.price ?? page.price,
        // A rating belongs with its count, so the pair comes from one place.
        ...(item.rating === undefined ? { rating: page.rating, reviews: page.reviews } : {}),
      };
    }),
  );
}
