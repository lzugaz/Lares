import { csvParseRows, dsvFormat } from "d3-dsv";

type ColumnKind = "number" | "date" | "text";

export type ChartColumn = {
  name: string;
  kind: ColumnKind;
  /** Currency symbol or "%" seen in the original strings. */
  unit?: "$" | "€" | "£" | "%";
  /** Whole numbers 1800-2200: an axis label like 2,024 would be wrong. */
  year?: boolean;
  /** Every date is the first of its month, so labels read "Jan 2026". */
  monthly?: boolean;
};

export type ChartTable = {
  columns: ChartColumn[];
  /** Numbers are numbers, dates are ISO strings (YYYY-MM-DD), text is trimmed. */
  rows: Record<string, unknown>[];
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const EMPTY = new Set(["", "-", "--", "n/a", "na", "null", "nan", "none", "undefined"]);
const SUFFIX: Record<string, number> = { k: 1e3, m: 1e6, mm: 1e6, b: 1e9, bn: 1e9, t: 1e12 };

export function isEmptyCell(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" && EMPTY.has(value.trim().toLowerCase()))
  );
}

/** "$1,234", "12%", "1.2k", "(5)" -> a number; undefined for anything else. */
export function parseNumber(
  value: unknown,
): { value: number; unit?: ChartColumn["unit"] } | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? { value } : undefined;
  if (typeof value !== "string") return undefined;
  let text = value.trim();
  if (!text) return undefined;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1).trim();
  }
  let unit: ChartColumn["unit"];
  const symbol = text.match(/^([-+]?)\s*([$€£])\s*/);
  if (symbol) {
    unit = symbol[2] as ChartColumn["unit"];
    text = `${symbol[1]}${text.slice(symbol[0].length)}`;
  }
  if (text.endsWith("%")) {
    unit = "%";
    text = text.slice(0, -1).trim();
  }
  const match = text.match(/^([-+]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?)\s*([a-zA-Z]{1,2})?$/);
  if (!match?.[1] || !/\d/.test(match[1])) return undefined;
  let number = Number(match[1].replaceAll(",", ""));
  if (match[2]) {
    const multiplier = SUFFIX[match[2].toLowerCase()];
    if (!multiplier) return undefined;
    number *= multiplier;
  }
  if (!Number.isFinite(number)) return undefined;
  return { value: negative ? -number : number, unit };
}

function monthIndex(name: string): number {
  return MONTHS.indexOf(name.slice(0, 3).toLowerCase());
}

function isoDate(year: number, month: number, day: number): string | undefined {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1) return undefined;
  if (date.getUTCDate() !== day) return undefined;
  return date.toISOString().slice(0, 10);
}

function expandYear(year: number): number {
  return year < 100 ? 2000 + year : year;
}

/** Common dates ("2026-01", "Jan 2026", "1/15/2026", "15 Jan 2026") as YYYY-MM-DD. */
export function parseDate(value: unknown): { iso: string; monthly: boolean } | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim().replace(/\s+/g, " ");
  const found = (pattern: RegExp) => pattern.exec(text);
  const year4 = found(/^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?(?:[T ].*)?$/);
  if (year4) {
    const iso = isoDate(Number(year4[1]), Number(year4[2]), Number(year4[3] ?? 1));
    return iso ? { iso, monthly: !year4[3] } : undefined;
  }
  const numeric = found(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (numeric) {
    const [a, b] = [Number(numeric[1]), Number(numeric[2])];
    // Month first, unless that cannot be a month.
    const [month, day] = a > 12 ? [b, a] : [a, b];
    const iso = isoDate(expandYear(Number(numeric[3])), month, day);
    return iso ? { iso, monthly: false } : undefined;
  }
  const monthYear = found(/^([A-Za-z]{3,9})\.?[ ,'-]+(\d{4}|\d{2})$/);
  if (monthYear) {
    const month = monthIndex(monthYear[1] as string);
    const iso = month < 0 ? undefined : isoDate(expandYear(Number(monthYear[2])), month + 1, 1);
    return iso ? { iso, monthly: true } : undefined;
  }
  const monthDay = found(/^([A-Za-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/);
  if (monthDay) {
    const month = monthIndex(monthDay[1] as string);
    const iso =
      month < 0 ? undefined : isoDate(Number(monthDay[3]), month + 1, Number(monthDay[2]));
    return iso ? { iso, monthly: false } : undefined;
  }
  const dayMonth = found(/^(\d{1,2}) ([A-Za-z]{3,9})\.?,? (\d{4})$/);
  if (dayMonth) {
    const month = monthIndex(dayMonth[2] as string);
    const iso =
      month < 0 ? undefined : isoDate(Number(dayMonth[3]), month + 1, Number(dayMonth[1]));
    return iso ? { iso, monthly: false } : undefined;
  }
  return undefined;
}

/** Rows from an array of objects, an array of arrays (header first), or CSV/TSV/JSON text. */
function toRowObjects(data: unknown): Record<string, unknown>[] {
  if (typeof data === "string") return rowsFromText(data);
  if (!Array.isArray(data)) {
    throw new Error("data must be a list of row objects or CSV/TSV text.");
  }
  if (data.length > 1 && data.every((row) => typeof row === "string")) {
    return rowsFromText(data.join("\n"));
  }
  if (data.length > 1 && data.every(Array.isArray)) {
    const [header = [], ...rest] = data as unknown[][];
    return rest.map((row) =>
      Object.fromEntries(header.map((name, index) => [String(name), row[index] ?? null])),
    );
  }
  return data.filter(
    (row): row is Record<string, unknown> =>
      Boolean(row) && typeof row === "object" && !Array.isArray(row),
  );
}

function rowsFromText(text: string): Record<string, unknown>[] {
  const trimmed = text.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed) as unknown;
    return toRowObjects(Array.isArray(parsed) ? parsed : [parsed]);
  }
  const firstLine = trimmed.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = firstLine.includes("\t") ? "\t" : firstLine.includes(",") ? "," : ";";
  const parsed =
    delimiter === "," ? csvParseRows(trimmed) : dsvFormat(delimiter).parseRows(trimmed);
  const [header = [], ...rest] = parsed.filter(
    (row) => !(row.length === 1 && row[0]?.trim() === ""),
  );
  return rest.map((row) =>
    Object.fromEntries(header.map((name, index) => [name.trim(), row[index] ?? ""])),
  );
}

function inferColumn(name: string, rows: Record<string, unknown>[]): ChartColumn {
  const cells = rows.map((row) => row[name]).filter((cell) => !isEmptyCell(cell));
  if (cells.length === 0) return { name, kind: "text" };
  const numbers = cells.map(parseNumber);
  if (numbers.every(Boolean)) {
    const units = new Set(numbers.map((n) => n?.unit).filter(Boolean));
    const year =
      numbers.every((n) => Number.isInteger(n?.value) && n!.value >= 1800 && n!.value <= 2200) &&
      !units.size;
    return { name, kind: "number", unit: units.size === 1 ? [...units][0] : undefined, year };
  }
  const dates = cells.map(parseDate);
  if (dates.every(Boolean)) {
    return {
      name,
      kind: "date",
      monthly: dates.every((date) => date?.monthly || date?.iso.endsWith("-01")),
    };
  }
  return { name, kind: "text" };
}

export function buildTable(data: unknown): ChartTable {
  const raw = toRowObjects(data);
  if (raw.length === 0)
    throw new Error("data has no rows; pass rows as objects or CSV text with a header line.");
  const names: string[] = [];
  for (const row of raw) {
    for (const key of Object.keys(row)) {
      if (!names.includes(key.trim())) names.push(key.trim());
    }
  }
  const trimmedRows = raw.map((row) =>
    Object.fromEntries(Object.entries(row).map(([key, value]) => [key.trim(), value])),
  );
  const columns = names.map((name) => inferColumn(name, trimmedRows));
  const rows = trimmedRows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const column of columns) {
      const cell = row[column.name];
      if (isEmptyCell(cell)) out[column.name] = null;
      else if (column.kind === "number") out[column.name] = parseNumber(cell)?.value ?? null;
      else if (column.kind === "date") out[column.name] = parseDate(cell)?.iso ?? null;
      else out[column.name] = String(cell).trim();
    }
    return out;
  });
  return { columns, rows };
}

export function describeColumns(columns: ChartColumn[]): string {
  return columns.map((column) => `${column.name} (${column.kind})`).join(", ");
}

/** Exact name first, then ignoring case, spaces and punctuation. */
export function findColumn(table: ChartTable, wanted: string, role: string): ChartColumn {
  const key = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const found =
    table.columns.find((column) => column.name === wanted.trim()) ??
    table.columns.find((column) => key(column.name) === key(wanted));
  if (found) return found;
  throw new Error(
    `${role} column "${wanted}" is not in the data. Available columns: ${describeColumns(table.columns)}. Use one of these names exactly, or leave ${role} out to let make_chart choose.`,
  );
}

export function dateLabel(iso: string, monthly: boolean): string {
  const date = new Date(`${iso}T00:00:00Z`);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    ...(monthly ? {} : { day: "numeric" }),
    year: "numeric",
  }).format(date);
}
