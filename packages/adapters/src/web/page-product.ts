import type { WebPageProduct } from "@lares/adapter-kit";

const MAX_IMAGES = 3;
const MAX_URL_LENGTH = 2_048;
const MAX_NAME_LENGTH = 200;
const MAX_DEPTH = 6;
/** Longer than any tag whose attributes are read here, so one endless tag costs little. */
const MAX_TAG_LENGTH = 8_192;

export type ProductNode = Record<string, unknown>;

/**
 * The one product a shop's page publishes about itself for search engines and link previews:
 * schema.org JSON-LD, then Open Graph tags for what that leaves out. Nothing when the page describes
 * no product or several, as a list or an article does: a price or photo is never picked from several
 * products, or taken from the page's running text. All of it is what the page says, not checked.
 */
export function pageProduct(html: string, pageUrl: string): WebPageProduct | undefined {
  const products: ProductNode[] = [];
  for (const body of jsonLdBodies(html)) {
    try {
      collectProducts(JSON.parse(body), products);
    } catch {
      // Another script on the page may still be readable.
    }
  }
  // Review and theme plugins often state the shop's one product again.
  if (new Set(products.map(productName)).size > 1) return undefined;
  const meta = metaTags(html);
  const tag = (...keys: string[]) => keys.flatMap((key) => meta.get(key) ?? []);
  const tagPrice = tag("product:price:amount", "og:price:amount")[0];
  const tagged = tag("og:type")[0]?.toLowerCase().startsWith("product") || tagPrice !== undefined;
  if (!products.length && !tagged) return undefined;

  const first = <T>(read: (node: ProductNode) => T | undefined) =>
    products.map(read).find((value) => value !== undefined);
  const name = first(productName) ?? text(tag("og:title")[0]);
  const images = [
    ...products.flatMap((node) => imageAddresses(node.image)),
    ...tag("og:image:secure_url", "og:image", "og:image:url"),
  ].flatMap((address) => httpsAddress(address, pageUrl) ?? []);
  const price =
    first((node) => offersPrice(node)) ??
    priceText([tagPrice], tag("product:price:currency", "og:price:currency")[0]);
  const inStock = first((node) => offersInStock(node));
  const product: WebPageProduct = {
    ...(name ? { name: name.slice(0, MAX_NAME_LENGTH) } : {}),
    ...(price ? { price } : {}),
    ...(inStock === undefined ? {} : { inStock }),
    ...first((node) => rating(node.aggregateRating)),
    images: [...new Set(images)].slice(0, MAX_IMAGES),
  };
  return product.price || product.images.length ? product : undefined;
}

/** Finds a case-insensitive literal from `from` on; linear, unlike a pattern spanning the page. */
function find(html: string, literal: RegExp, from: number): number {
  literal.lastIndex = from;
  return literal.exec(html)?.index ?? -1;
}

function* openTags(html: string, name: string): Generator<{ attributes: string; end: number }> {
  const open = new RegExp(`<${name}\\b`, "gi");
  let position = 0;
  for (;;) {
    const start = find(html, open, position);
    const end = start === -1 ? -1 : html.indexOf(">", start);
    if (end === -1) return;
    yield { attributes: html.slice(start, Math.min(end, start + MAX_TAG_LENGTH)), end: end + 1 };
    position = end + 1;
  }
}

function* jsonLdBodies(html: string): Generator<string> {
  const close = /<\/script/gi;
  for (const { attributes, end } of openTags(html, "script")) {
    if (!/application\/ld\+json/i.test(attributes)) continue;
    const finish = find(html, close, end);
    if (finish === -1) return;
    yield html.slice(end, finish);
  }
}

const ATTRIBUTE = /\s([a-z:-]{1,32})\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/gi;

function metaTags(html: string): Map<string, string[]> {
  const tags = new Map<string, string[]>();
  for (const { attributes } of openTags(html, "meta")) {
    const found = new Map(
      [...attributes.matchAll(ATTRIBUTE)].map((match) => [
        match[1]!.toLowerCase(),
        match[2] ?? match[3] ?? match[4] ?? "",
      ]),
    );
    const key = (found.get("property") ?? found.get("name"))?.toLowerCase();
    const content = decodeEntities(found.get("content") ?? "").trim();
    if (key && content) tags.set(key, [...(tags.get(key) ?? []), content]);
  }
  return tags;
}

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };

/** The entities found in attribute values; any other stays as written. */
function decodeEntities(value: string): string {
  return value.replace(
    /&(?:#(\d{1,6})|#x([\da-f]{1,6})|(amp|quot|apos|lt|gt));/gi,
    (whole, ...m) => {
      const [decimal, hex, name] = m as Array<string | undefined>;
      if (name) return ENTITIES[name.toLowerCase()]!;
      const code = decimal ? Number(decimal) : Number.parseInt(hex!, 16);
      return code > 0 && code <= 0x10_ff_ff ? String.fromCodePoint(code) : whole;
    },
  );
}

const list = (value: unknown): unknown[] =>
  value === undefined || value === null ? [] : [value].flat();
const nodes = (value: unknown): ProductNode[] =>
  list(value).filter((item): item is ProductNode => typeof item === "object" && item !== null);
const isType = (node: ProductNode, ...types: string[]) =>
  list(node["@type"]).some((type) =>
    types.includes(String(type).replace(/^https?:\/\/schema\.org\//, "")),
  );

function text(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.replace(/\s+/g, " ").trim() || undefined;
}

export const productName = (product: ProductNode) => text(product.name);

/** The products a page is about. Those it only mentions, such as related items, are not walked. */
export function collectProducts(data: unknown, found: ProductNode[], depth = 0): void {
  if (depth > MAX_DEPTH) return;
  for (const node of nodes(data)) {
    if (isType(node, "Product", "ProductGroup", "IndividualProduct", "Book")) found.push(node);
    else for (const key of ["@graph", "mainEntity"]) collectProducts(node[key], found, depth + 1);
  }
}

function imageAddresses(value: unknown): string[] {
  return list(value).flatMap((image) => {
    if (typeof image === "string") return [image];
    const node = nodes(image)[0];
    return list(node?.contentUrl ?? node?.url).filter((url) => typeof url === "string");
  });
}

/** Shops often still write http or no scheme for photos they serve over https. */
function httpsAddress(address: string, pageUrl: string): string | undefined {
  if (!URL.canParse(address, pageUrl)) return undefined;
  const url = new URL(address, pageUrl);
  if (url.protocol === "http:" && !url.port) url.protocol = "https:";
  return url.protocol === "https:" && url.href.length <= MAX_URL_LENGTH ? url.href : undefined;
}

/** A product's offers, or for a product sold in variants, the offers of all of them. */
export function productOffers(product: ProductNode): ProductNode[] {
  return [
    ...nodes(product.offers),
    ...nodes(product.hasVariant).flatMap((variant) => nodes(variant.offers)),
  ].flatMap((offer) =>
    isType(offer, "AggregateOffer") && offer.lowPrice === undefined ? nodes(offer.offers) : [offer],
  );
}

function offersPrice(product: ProductNode): string | undefined {
  const stated = productOffers(product).map((offer) => {
    const specs = nodes(offer.priceSpecification);
    // Several specifications are a list price, a sale price or a price per unit: not one price.
    const spec: ProductNode = specs.length === 1 ? specs[0]! : {};
    return {
      amounts:
        offer.lowPrice === undefined
          ? [offer.price ?? spec.price]
          : [offer.lowPrice, offer.highPrice ?? offer.lowPrice],
      currency: offer.priceCurrency ?? spec.priceCurrency,
    };
  });
  if (new Set(stated.map((offer) => offer.currency)).size !== 1) return undefined;
  return priceText(
    stated.flatMap((offer) => offer.amounts),
    stated[0]!.currency,
  );
}

function offersInStock(product: ProductNode): boolean | undefined {
  const states = productOffers(product).flatMap((offer) => text(offer.availability) ?? []);
  if (!states.length) return undefined;
  return states.some((state) => !/(?:OutOfStock|SoldOut|Discontinued)$/i.test(state));
}

// schema.org writes a dot for decimals; "1,299" alone could mean either, so it is not read.
const AMOUNT = /^(?:\d+(?:\.\d+)?|\d{1,3}(?:,\d{3})+\.\d{1,2})$/;

/** The price, or the range when the amounts differ. Nothing if any of them cannot be read. */
function priceText(amounts: unknown[], currency: unknown): string | undefined {
  const code = text(currency)?.toUpperCase();
  if (!amounts.length || !code || !/^[A-Z]{3}$/.test(code)) return undefined;
  const read = amounts.map((amount) => {
    const written = typeof amount === "number" ? String(amount) : text(amount);
    return written && AMOUNT.test(written) ? Number(written.replaceAll(",", "")) : 0;
  });
  if (read.some((amount) => !(amount > 0 && amount < 1e9))) return undefined;
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: code });
  const low = Math.min(...read);
  const high = Math.max(...read);
  return low === high ? money.format(low) : `${money.format(low)} – ${money.format(high)}`;
}

/** Stars out of five and how many people gave them. */
function rating(value: unknown): Pick<WebPageProduct, "rating" | "reviews"> | undefined {
  const node = nodes(value)[0];
  const best = Number(node?.bestRating ?? 5);
  const stars = (Number(node?.ratingValue) / best) * 5;
  if (!node || !(best > 0) || !(stars > 0 && stars <= 5)) return undefined;
  const reviews = Number(node.reviewCount ?? node.ratingCount);
  return {
    rating: Math.round(stars * 10) / 10,
    ...(Number.isSafeInteger(reviews) && reviews > 0 ? { reviews } : {}),
  };
}
