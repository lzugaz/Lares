import type { WebPageProduct } from "@lares/adapter-kit";
import type { ProductInput } from "@lares/contracts";
import { normalizedHttpUrl, urlSite } from "@lares/core/egress";
import { getLogger } from "@lares/logging";
import { MAX_FETCH_URL_LENGTH } from "../../approvals/approval-ask.js";
import type { RunContext } from "../assembly/run-context.js";
import { addressGiven } from "./run-tools-page-images.js";

/** All pages are read at once, and a slow shop only costs its own card the details. */
const PAGES_TIMEOUT_MS = 10_000;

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
  const signal = AbortSignal.any([ctx.context.signal, AbortSignal.timeout(PAGES_TIMEOUT_MS)]);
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
