import type {
  TableBlock,
  TableCell,
  TableColumn,
  TableHighlight,
  TableTotal,
} from "@lares/contracts";
import { isEmptyCell, linkParts, parseDate, parseNumber } from "./table-values.js";

const NUMERIC = new Set(["number", "currency", "percent"]);
export const isNumericColumn = (column: TableColumn) => NUMERIC.has(column.format);

/** Numbers line up at the end, flags in the middle, everything else reads from the start. */
export function columnAlign(column: TableColumn): "start" | "center" | "end" {
  if (column.align) return column.align;
  if (isNumericColumn(column)) return "end";
  return column.format === "boolean" ? "center" : "start";
}

const formatters = new Map<string, Intl.NumberFormat>();
function numberFormat(locale: string, options: Intl.NumberFormatOptions) {
  const key = `${locale}|${JSON.stringify(options)}`;
  let format = formatters.get(key);
  if (!format) {
    try {
      format = new Intl.NumberFormat(locale, options);
    } catch {
      format = new Intl.NumberFormat(undefined, { ...options, style: "decimal" });
    }
    formatters.set(key, format);
  }
  return format;
}

function formatNumber(value: number, column: TableColumn, locale: string): string {
  const decimals = column.decimals;
  const digits =
    decimals === undefined
      ? {}
      : { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  if (column.format === "currency") {
    return numberFormat(locale, {
      style: "currency",
      currency: column.currency ?? "USD",
      ...digits,
    }).format(value);
  }
  if (column.format === "percent") {
    return numberFormat(locale, { style: "unit", unit: "percent", ...digits }).format(value);
  }
  return numberFormat(locale, { maximumFractionDigits: 20, ...digits }).format(value);
}

function formatDate(value: string, locale: string): string {
  const iso = parseDate(value);
  if (!iso) return value;
  if (iso.length === 10) {
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
      new Date(`${iso}T00:00:00Z`),
    );
  }
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

/** A cell as the reader sees it. Values that do not fit their column show as written. */
export function formatCell(cell: TableCell, column: TableColumn, locale = "en-US"): string {
  if (cell === null) return "";
  if (typeof cell === "boolean")
    return column.format === "boolean" ? (cell ? "✓" : "✗") : String(cell);
  if (typeof cell === "number")
    return isNumericColumn(column) ? formatNumber(cell, column, locale) : String(cell);
  if (column.format === "date") return formatDate(cell, locale);
  if (column.format === "link") return linkParts(cell)?.text ?? cell;
  return cell;
}

/** Empty cells always sink; numbers come before words; dates compare as times. */
function compareCells(a: TableCell, b: TableCell, column: TableColumn): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "number") return -1;
  if (typeof b === "number") return 1;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  if (column.format === "date") {
    const x = Date.parse(parseDate(String(a)) ?? "");
    const y = Date.parse(parseDate(String(b)) ?? "");
    if (!Number.isNaN(x) && !Number.isNaN(y)) return x - y;
  }
  const text = (cell: TableCell) =>
    column.format === "link" && typeof cell === "string"
      ? (linkParts(cell)?.text ?? cell)
      : String(cell);
  return text(a).localeCompare(text(b), undefined, { numeric: true, sensitivity: "base" });
}

/** A stable sort on one column; empty cells stay last whichever way it runs. */
export function sortTableRows(
  rows: readonly TableCell[][],
  columns: readonly TableColumn[],
  index: number,
  desc: boolean,
): TableCell[][] {
  const column = columns[index];
  if (!column) return [...rows];
  const factor = desc ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = a[index] ?? null;
    const y = b[index] ?? null;
    const emptyX = isEmptyCell(x);
    const emptyY = isEmptyCell(y);
    if (emptyX || emptyY) return Number(emptyX) - Number(emptyY);
    return factor * compareCells(x, y, column);
  });
}

/** Every column's sum or average over the given rows, as a cell. */
export function tableTotals(
  columns: readonly TableColumn[],
  rows: readonly TableCell[][],
  totals: readonly TableTotal[],
): TableCell[] {
  return columns.map((column, index) => {
    const total = totals.find((entry) => entry.column === column.name);
    if (!total) return null;
    const numbers = rows
      .map((row) => row[index])
      .filter((cell): cell is number => typeof cell === "number");
    if (numbers.length === 0) return null;
    const sum = numbers.reduce((acc, n) => acc + n, 0);
    // Round away float noise such as 0.1 + 0.2.
    const value = total.op === "avg" ? sum / numbers.length : sum;
    return Math.round(value * 1e8) / 1e8;
  });
}

function matches(cell: TableCell, column: TableColumn, rule: TableHighlight): boolean {
  if (cell === null) return false;
  if (rule.op === "contains") {
    return formatCell(cell, column).toLowerCase().includes(String(rule.value).toLowerCase());
  }
  let order: number;
  if (typeof cell === "number") {
    const wanted = typeof rule.value === "number" ? rule.value : parseNumber(rule.value)?.value;
    if (wanted === undefined) return rule.op === "!=";
    order = cell - wanted;
  } else if (column.format === "date" && typeof cell === "string") {
    const wanted = parseDate(String(rule.value));
    if (!wanted) return rule.op === "!=";
    order = Date.parse(parseDate(cell) ?? cell) - Date.parse(wanted);
    if (Number.isNaN(order)) return false;
  } else {
    const wanted = String(typeof cell === "boolean" ? cell : rule.value).toLowerCase();
    const have = String(cell).toLowerCase();
    if (typeof cell === "boolean") {
      order =
        have === String(rule.value).toLowerCase() ||
        (cell ? /^(yes|true)$/i : /^(no|false)$/i).test(String(rule.value))
          ? 0
          : 1;
    } else {
      order = have === wanted ? 0 : have < wanted ? -1 : 1;
    }
  }
  switch (rule.op) {
    case ">":
      return order > 0;
    case ">=":
      return order >= 0;
    case "<":
      return order < 0;
    case "<=":
      return order <= 0;
    case "=":
      return order === 0;
    default:
      return order !== 0;
  }
}

/** The tone of the first highlight rule a cell meets, if any. */
export function cellTone(
  cell: TableCell,
  column: TableColumn,
  rules: readonly TableHighlight[] | undefined,
): TableHighlight["tone"] | undefined {
  return rules?.find((rule) => rule.column === column.name && matches(cell, column, rule))?.tone;
}

/** The cells a spreadsheet gets: true values, so numbers stay numbers and dates stay ISO. */
function rawText(cell: TableCell): string {
  return cell === null ? "" : String(cell);
}

// A leading = + - @ would run as a formula in a spreadsheet, so text gets a quote in front.
const FORMULA = /^\s*[=+\-@]/;
const inert = (cell: TableCell) =>
  typeof cell === "string" && FORMULA.test(cell) && !parseNumber(cell) ? `'${cell}` : rawText(cell);

export function tableToDelimited(
  columns: readonly TableColumn[],
  rows: readonly TableCell[][],
  delimiter: "," | "\t",
): string {
  const field = (text: string) => {
    const flat = delimiter === "\t" ? text.replace(/[\t\r\n]+/g, " ") : text;
    return flat.includes('"') || flat.includes(delimiter) || /[\r\n]/.test(flat)
      ? `"${flat.replace(/"/g, '""')}"`
      : flat;
  };
  const header = columns.map((column) => field(column.label)).join(delimiter);
  return [header, ...rows.map((row) => row.map((cell) => field(inert(cell))).join(delimiter))].join(
    "\n",
  );
}

/** The card as plain lines for readers that only show text: title, then one row per line. */
export function tableTextLines(block: TableBlock, { maxRows = 20 } = {}): string[] {
  const rows = block.rows.slice(0, maxRows).map((row) =>
    row
      .map((cell, index) => {
        const column = block.columns[index];
        return column ? formatCell(cell, column).replace(/\s+/g, " ") : "";
      })
      .join(" | "),
  );
  const hidden = block.rows.length + (block.truncated ?? 0) - rows.length;
  return [
    ...(block.title ? [block.title] : []),
    block.columns.map((column) => column.label).join(" | "),
    ...rows,
    ...(hidden > 0 ? [`(${hidden} more rows)`] : []),
  ];
}

export type TableSort = { column: string; desc: boolean } | null;

/** The next sort when a reader presses a column: ascending, then descending, then as sent. */
export function nextTableSort(current: TableSort, column: string): TableSort {
  if (current?.column !== column) return { column, desc: false };
  return current.desc ? null : { column, desc: true };
}

/** The rows a reader sees: filtered by text, sorted, and gathered under their group. */
export function viewTableRows(
  block: Pick<TableBlock, "columns" | "rows" | "groupBy">,
  {
    query = "",
    sort = null,
    locale = "en-US",
  }: { query?: string; sort?: TableSort; locale?: string },
): TableCell[][] {
  const needle = query.trim().toLowerCase();
  let rows = needle
    ? block.rows.filter((row) =>
        row.some((cell, index) => {
          const column = block.columns[index];
          return column ? formatCell(cell, column, locale).toLowerCase().includes(needle) : false;
        }),
      )
    : [...block.rows];
  const sortIndex = sort ? block.columns.findIndex((column) => column.name === sort.column) : -1;
  if (sort && sortIndex >= 0) rows = sortTableRows(rows, block.columns, sortIndex, sort.desc);
  const groupIndex = block.columns.findIndex((column) => column.name === block.groupBy);
  if (groupIndex >= 0) {
    const order = [...new Set(rows.map((row) => String(row[groupIndex] ?? "")))];
    rows.sort(
      (a, b) =>
        order.indexOf(String(a[groupIndex] ?? "")) - order.indexOf(String(b[groupIndex] ?? "")),
    );
  }
  return rows;
}
