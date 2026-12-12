import type { TableCell, TableFormat } from "@lares/contracts";

/** Text a person writes for "nothing here". */
const EMPTY_TEXT = /^(?:-|--|–|—|n\/a|na|null|none|nan|undefined)?$/i;

export const isEmptyCell = (value: unknown): boolean =>
  value === null ||
  value === undefined ||
  (typeof value === "string" && EMPTY_TEXT.test(value.trim()));

const CURRENCY_SYMBOLS: Record<string, string> = {
  $: "USD",
  "€": "EUR",
  "£": "GBP",
  "¥": "JPY",
  "₹": "INR",
};
const CURRENCY_SYMBOL = /[$€£¥₹]/;

type ParsedNumber = {
  value: number;
  currency?: string;
  percent: boolean;
  /** Digits after the point as written. */
  decimals: number;
};

const PLAIN_NUMBER = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$|^\.\d+$/;

/** "1234", "$1,234.50", "-12%", "(1,200)" and "1 234" read as numbers; "007" and "12abc" do not. */
export function parseNumber(text: string): ParsedNumber | null {
  let rest = text.trim().replace(/−/g, "-");
  if (!rest) return null;
  let negative = false;
  if (/^\(.*\)$/.test(rest)) {
    negative = true;
    rest = rest.slice(1, -1).trim();
  }
  if (/^[+-]/.test(rest)) {
    negative = negative || rest.startsWith("-");
    rest = rest.slice(1).trim();
  }
  let currency: string | undefined;
  const lead = rest[0] ?? "";
  if (CURRENCY_SYMBOL.test(lead)) {
    currency = CURRENCY_SYMBOLS[lead];
    rest = rest.slice(1).trim();
    if (/^[+-]/.test(rest)) {
      negative = negative || rest.startsWith("-");
      rest = rest.slice(1).trim();
    }
  }
  const percent = rest.endsWith("%");
  if (percent) rest = rest.slice(0, -1).trim();
  rest = rest.replace(/(?<=\d) (?=\d{3}\b)/g, "");
  if (!PLAIN_NUMBER.test(rest) || /^0\d/.test(rest)) return null;
  const clean = rest.replace(/,/g, "");
  const value = Number(clean);
  if (!Number.isFinite(value)) return null;
  return {
    value: negative ? -value : value,
    currency,
    percent,
    decimals: clean.split(".")[1]?.length ?? 0,
  };
}

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const ISO_DATE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

const pad = (value: number, size = 2) => String(value).padStart(size, "0");

function isoDay(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? `${pad(year, 4)}-${pad(month)}-${pad(day)}`
    : null;
}

/** An ISO date (or date-time) from the date forms people write, or null. */
export function parseDate(text: string): string | null {
  const value = text.trim();
  if (ISO_DATE.test(value)) {
    const [datePart = "", timePart] = value.split(/[T ]/);
    const [year, month, day] = datePart.split("-").map(Number);
    if (!isoDay(year ?? 0, month ?? 0, day ?? 0)) return null;
    return timePart ? `${datePart}T${value.slice(datePart.length + 1)}` : datePart;
  }
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (slash) {
    // Month first, unless that cannot be a month.
    const [first, second, year] = [Number(slash[1]), Number(slash[2]), Number(slash[3])];
    return first > 12 ? isoDay(year, second, first) : isoDay(year, first, second);
  }
  const named =
    /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(value) ??
    /^(\d{1,2}) ([A-Za-z]{3,9})\.?,? (\d{4})$/.exec(value);
  if (named) {
    const dayFirst = /^\d/.test(named[1] ?? "");
    const monthName = ((dayFirst ? named[2] : named[1]) ?? "").slice(0, 3).toLowerCase();
    const month = MONTHS.indexOf(monthName) + 1;
    const day = Number(dayFirst ? named[1] : named[2]);
    return month ? isoDay(Number(named[3]), month, day) : null;
  }
  return null;
}

const LINK = /^https?:\/\/[^\s<>]+$/i;
const MARKDOWN_LINK = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/i;

/** A link cell's address and the text to show for it. */
export function linkParts(cell: string): { href: string; text: string } | null {
  const trimmed = cell.trim();
  const markdown = MARKDOWN_LINK.exec(trimmed);
  if (markdown) return { text: markdown[1] ?? "", href: markdown[2] ?? "" };
  if (!LINK.test(trimmed) || !URL.canParse(trimmed)) return null;
  const url = new URL(trimmed);
  const path = url.pathname === "/" ? "" : url.pathname;
  return { href: trimmed, text: `${url.hostname.replace(/^www\./, "")}${path}${url.search}` };
}

function parseBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  if (text === "true" || text === "yes") return true;
  if (text === "false" || text === "no") return false;
  return null;
}

/** Codes, years, phone numbers and the like are identifiers, not quantities to group and sum. */
const IDENTIFIER_LABEL =
  /(?:^|[\s_.-])(?:id|year|zip|zipcode|postcode|postal|code|phone|sku|isbn)(?:\s\(\d+\))?$/i;

export type ColumnShape = {
  format: TableFormat;
  currency?: string;
  decimals?: number;
};

const MAX_INFERRED_DECIMALS = 2;

/** The format and number style the non-empty values of a column suggest. */
export function inferColumn(values: readonly unknown[], label: string): ColumnShape {
  const present = values.filter((value) => !isEmptyCell(value));
  if (present.length === 0) return { format: "text" };
  if (present.every((value) => parseBoolean(value) !== null)) return { format: "boolean" };
  const texts = present.map((value) => (typeof value === "string" ? value.trim() : null));
  if (texts.every((text) => text !== null && linkParts(text))) return { format: "link" };
  if (texts.every((text) => text !== null && parseDate(text))) return { format: "date" };
  if (IDENTIFIER_LABEL.test(label.trim())) return { format: "text" };
  const numbers = present.map((value) =>
    typeof value === "number"
      ? Number.isFinite(value)
        ? { value, percent: false, decimals: decimalsOf(value) }
        : null
      : typeof value === "string"
        ? parseNumber(value)
        : null,
  );
  if (numbers.some((parsed) => parsed === null)) return { format: "text" };
  const parsed = numbers.filter((entry): entry is ParsedNumber => entry !== null);
  const decimals = Math.min(MAX_INFERRED_DECIMALS, Math.max(...parsed.map((n) => n.decimals)));
  if (parsed.every((n) => n.percent)) return { format: "percent", decimals };
  const currency = parsed[0]?.currency;
  if (currency && parsed.every((n) => n.currency === currency)) {
    return { format: "currency", currency, decimals: decimals === 0 ? 0 : 2 };
  }
  return { format: "number", decimals };
}

function decimalsOf(value: number): number {
  return Number.isInteger(value) ? 0 : (String(value).split(".")[1]?.length ?? 0);
}

/** A cell as the column's format stores it; what does not fit stays as the text it was. */
export function coerceCell(value: unknown, format: TableFormat): TableCell {
  if (isEmptyCell(value)) return null;
  if (typeof value === "object") return JSON.stringify(value);
  if (format === "number" || format === "currency" || format === "percent") {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    return typeof value === "string" ? (parseNumber(value)?.value ?? value) : String(value);
  }
  if (format === "boolean") return parseBoolean(value) ?? String(value);
  const text = typeof value === "string" ? value : String(value);
  if (format === "date") return parseDate(text) ?? text;
  return text;
}
