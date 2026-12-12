import type {
  TableBlock,
  TableCell,
  TableColumn,
  TableHighlight,
  TableTotal,
} from "@lares/contracts";
import {
  MAX_TABLE_CELL_LENGTH,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_JSON_LENGTH,
  MAX_TABLE_ROWS,
  TABLE_FORMATS,
  TABLE_HIGHLIGHT_OPS,
  TABLE_TONES,
} from "@lares/contracts";
import { csvParseRows, tsvParseRows } from "d3-dsv";
import type { ColumnShape } from "./table-values.js";
import { coerceCell, inferColumn, isEmptyCell } from "./table-values.js";
import { sortTableRows, viewTableRows } from "./table-view.js";

/** A mistake in what the bot passed; the message says how to fix it. */
export class TableInputError extends Error {}

type Grid = { headers: string[]; rows: unknown[][] };

const list = (names: readonly string[]) => names.map((name) => `"${name}"`).join(", ");
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function splitMarkdownRow(line: string): string[] {
  const cells = line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replace(/\\\|/g, "|").trim());
  return cells;
}

const MARKDOWN_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function textRows(text: string): unknown[][] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  if (
    lines.length >= 2 &&
    lines[1] !== undefined &&
    MARKDOWN_SEPARATOR.test(lines[1]) &&
    lines[1].includes("-")
  ) {
    return lines.filter((_, index) => index !== 1).map(splitMarkdownRow);
  }
  const first = lines[0] ?? "";
  const tabs = (first.match(/\t/g) ?? []).length;
  const commas = (first.match(/,/g) ?? []).length;
  const semicolons = (first.match(/;/g) ?? []).length;
  if (tabs > 0 && tabs >= commas) return tsvParseRows(text);
  if (semicolons > commas)
    return text
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => l.split(";"));
  return csvParseRows(text);
}

function toGrid(data: unknown): Grid {
  if (typeof data === "string") {
    const text = data.trim();
    if (/^[[{]/.test(text)) {
      try {
        return toGrid(JSON.parse(text));
      } catch {
        // Not JSON after all: read it as delimited text.
      }
    }
    return toGrid(textRows(text.replace(/^﻿/, "")));
  }
  if (!Array.isArray(data)) {
    throw new TableInputError(
      "data must be an array of row objects, an array of arrays whose first row is the header, or CSV, TSV or markdown table text. Use data_path for a .csv, .tsv, .json or .xlsx file in your home.",
    );
  }
  if (data.length === 0) throw new TableInputError("data has no rows.");
  if (data.every(isRecord)) {
    const headers = [...new Set(data.flatMap((row) => Object.keys(row)))];
    return { headers, rows: data.map((row) => headers.map((header) => row[header])) };
  }
  if (data.every(Array.isArray)) {
    const [header = [], ...rows] = data as unknown[][];
    return { headers: header.map((cell) => String(cell ?? "")), rows };
  }
  throw new TableInputError(
    "data rows must all be objects or all be arrays; do not mix them. For arrays, the first row is the header.",
  );
}

/** Blank and repeated headers get names, so every column can be told apart. */
function uniqueHeaders(headers: readonly string[]): string[] {
  const seen = new Set<string>();
  return headers.map((raw, index) => {
    const base = raw.trim().replace(/\s+/g, " ") || `Column ${index + 1}`;
    let name = base;
    for (let n = 2; seen.has(name.toLowerCase()); n++) name = `${base} (${n})`;
    seen.add(name.toLowerCase());
    return name;
  });
}

type ColumnSpec = {
  name?: unknown;
  label?: unknown;
  format?: unknown;
  currency?: unknown;
  decimals?: unknown;
  align?: unknown;
};

function resolveColumn(names: readonly string[], ref: unknown, what: string): number {
  const wanted = String(ref ?? "")
    .trim()
    .toLowerCase();
  const index = names.findIndex((name) => name.toLowerCase() === wanted);
  if (index >= 0) return index;
  throw new TableInputError(
    `Unknown column "${String(ref)}" in ${what}. Available columns: ${list(names)}.`,
  );
}

function specFor(raw: unknown): ColumnSpec {
  if (typeof raw === "string") return { name: raw };
  if (isRecord(raw)) return raw;
  throw new TableInputError(
    "columns entries are a column name or {name, label?, format?, currency?, decimals?, align?}.",
  );
}

function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  what: string,
): T | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const found = allowed.find((option) => option === String(value).trim().toLowerCase());
  if (found) return found;
  throw new TableInputError(
    `${what} "${String(value)}" is not valid. Use one of: ${list(allowed)}.`,
  );
}

const ALIGN_WORDS: Record<string, "start" | "center" | "end"> = {
  left: "start",
  start: "start",
  center: "center",
  right: "end",
  end: "end",
};

function alignOf(value: unknown): "start" | "center" | "end" | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const found = ALIGN_WORDS[String(value).trim().toLowerCase()];
  if (found) return found;
  throw new TableInputError(
    `align "${String(value)}" is not valid. Use one of: "left", "center", "right".`,
  );
}

/** A column holding only fractions (0.12) shown as a percent means 12%. */
function percentScale(values: readonly unknown[]): number {
  const numbers = values.filter((value): value is number => typeof value === "number");
  const everyFraction = numbers.length > 0 && numbers.every((n) => Math.abs(n) <= 1);
  return everyFraction && numbers.some((n) => !Number.isInteger(n)) ? 100 : 1;
}

function buildColumns(grid: Grid, names: string[], requested: unknown) {
  const specs: { index: number; spec: ColumnSpec }[] =
    requested === undefined || requested === null
      ? names.map((_, index) => ({ index, spec: {} }))
      : (() => {
          if (!Array.isArray(requested) || requested.length === 0) {
            throw new TableInputError(
              "columns must be a non-empty array of column names or objects.",
            );
          }
          return requested.map((raw) => {
            const spec = specFor(raw);
            return { index: resolveColumn(names, spec.name ?? spec.label, "columns"), spec };
          });
        })();
  if (specs.length > MAX_TABLE_COLUMNS) {
    throw new TableInputError(
      `Up to ${MAX_TABLE_COLUMNS} columns fit; pass columns to choose which to show. The data has ${names.length}.`,
    );
  }
  const columns: TableColumn[] = [];
  const cells: TableCell[][] = grid.rows.map(() => []);
  for (const { index, spec } of specs) {
    const name = names[index] ?? "";
    const values = grid.rows.map((row) => row[index]);
    const label = typeof spec.label === "string" && spec.label.trim() ? spec.label.trim() : name;
    const chosen = oneOf(spec.format, TABLE_FORMATS, `format for column "${name}"`);
    const shape: ColumnShape = chosen ? { format: chosen } : inferColumn(values, name);
    const numeric = ["number", "currency", "percent"].includes(shape.format);
    const decimals =
      spec.decimals === undefined || spec.decimals === null
        ? shape.decimals
        : Number(spec.decimals);
    if (
      decimals !== undefined &&
      !(Number.isInteger(decimals) && decimals >= 0 && decimals <= 10)
    ) {
      throw new TableInputError(
        `decimals for column "${name}" must be a whole number from 0 to 10.`,
      );
    }
    const given =
      spec.currency === undefined || spec.currency === null
        ? undefined
        : String(spec.currency).trim();
    if (given !== undefined && !/^[A-Za-z]{3}$/.test(given)) {
      throw new TableInputError(`currency "${given}" must be a 3-letter code such as "USD".`);
    }
    const currency =
      shape.format === "currency" ? (given?.toUpperCase() ?? shape.currency ?? "USD") : undefined;
    const scale = shape.format === "percent" && chosen ? percentScale(values) : 1;
    const align = alignOf(spec.align);
    columns.push({
      name,
      label,
      format: shape.format,
      ...(currency ? { currency } : {}),
      ...(numeric && decimals !== undefined ? { decimals } : {}),
      ...(align ? { align } : {}),
    });
    values.forEach((value, rowIndex) => {
      let cell = coerceCell(value, shape.format);
      if (typeof cell === "number" && scale !== 1) cell = Math.round(cell * scale * 1e10) / 1e10;
      if (typeof cell === "string" && cell.length > MAX_TABLE_CELL_LENGTH) {
        cell = `${cell.slice(0, MAX_TABLE_CELL_LENGTH - 1)}…`;
      }
      cells[rowIndex]?.push(cell);
    });
  }
  return { columns, cells };
}

function buildTotals(columns: TableColumn[], raw: unknown): TableTotal[] | undefined {
  if (raw === undefined || raw === null || raw === false) return undefined;
  const numeric = columns.filter((c) => ["number", "currency", "percent"].includes(c.format));
  const entries: unknown[] =
    raw === true ? numeric.map((c) => c.name) : Array.isArray(raw) ? raw : [raw];
  const names = columns.map((c) => c.name);
  const totals = entries.map((entry) => {
    const spec = isRecord(entry) ? entry : { column: entry };
    const column = columns[resolveColumn(names, spec.column ?? spec.name, "totals")];
    if (!column || !["number", "currency", "percent"].includes(column.format)) {
      throw new TableInputError(
        `totals needs number, currency or percent columns; "${column?.name}" is ${column?.format}. Numeric columns: ${list(numeric.map((c) => c.name))}.`,
      );
    }
    const op = oneOf(spec.op ?? "sum", ["sum", "avg"] as const, "totals op");
    return { column: column.name, op: op ?? "sum" };
  });
  return totals.length ? totals : undefined;
}

function buildHighlight(columns: TableColumn[], raw: unknown): TableHighlight[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) {
    throw new TableInputError("highlight must be an array of {column, op, value, tone}.");
  }
  const names = columns.map((c) => c.name);
  const rules = raw.map((entry) => {
    if (!isRecord(entry))
      throw new TableInputError("highlight must be an array of {column, op, value, tone}.");
    const column = columns[resolveColumn(names, entry.column, "highlight")];
    const op = oneOf(entry.op === "==" ? "=" : entry.op, TABLE_HIGHLIGHT_OPS, "highlight op");
    const tone = oneOf(entry.tone, TABLE_TONES, "highlight tone");
    const value = entry.value;
    if (!op || !tone || (typeof value !== "string" && typeof value !== "number")) {
      throw new TableInputError(
        `Each highlight rule needs column, op (${list(TABLE_HIGHLIGHT_OPS)}), value and tone (${list(TABLE_TONES)}).`,
      );
    }
    return { column: column?.name ?? "", op, value, tone };
  });
  return rules.length ? rules : undefined;
}

/** Cut rows from the end until the stored table fits its size limit. */
function fitRows(block: TableBlock): TableBlock {
  let rows = block.rows;
  while (rows.length > 1 && JSON.stringify(rows).length > MAX_TABLE_JSON_LENGTH) {
    rows = rows.slice(0, Math.floor(rows.length * 0.8));
  }
  const dropped = block.rows.length - rows.length;
  return dropped > 0 ? { ...block, rows, truncated: (block.truncated ?? 0) + dropped } : block;
}

/**
 * The table block for a show_table call. Rows come back sorted and grouped as asked, cells are
 * stored in the type their column shows, and a mistake raises an error that names the fix.
 */
export function buildTable(args: Record<string, unknown>): TableBlock {
  const grid = toGrid(args.data);
  if (grid.headers.length === 0) throw new TableInputError("data has no columns.");
  const names = uniqueHeaders(grid.headers);
  if (names.length > MAX_TABLE_COLUMNS && args.columns === undefined) {
    throw new TableInputError(
      `The data has ${names.length} columns and up to ${MAX_TABLE_COLUMNS} fit; pass columns to choose which to show. Available columns: ${list(names)}.`,
    );
  }
  const { columns, cells } = buildColumns(grid, names, args.columns);
  const colNames = columns.map((c) => c.name);
  let rows = cells.filter((row) => row.some((cell) => !isEmptyCell(cell)));
  if (rows.length === 0) throw new TableInputError("data has a header but no rows.");

  const sortIndex =
    args.sort_by === undefined || args.sort_by === null
      ? -1
      : resolveColumn(colNames, args.sort_by, "sort_by");
  const groupIndex =
    args.group_by === undefined || args.group_by === null
      ? -1
      : resolveColumn(colNames, args.group_by, "group_by");
  const desc = args.sort_desc === true;
  if (sortIndex >= 0) rows = sortTableRows(rows, columns, sortIndex, desc);
  if (groupIndex >= 0) rows = viewTableRows({ columns, rows, groupBy: colNames[groupIndex] }, {});
  const title =
    typeof args.title === "string" && args.title.trim()
      ? args.title.trim().slice(0, 200)
      : undefined;
  const totals = buildTotals(columns, args.totals);
  const highlight = buildHighlight(columns, args.highlight);
  const overRows = Math.max(0, rows.length - MAX_TABLE_ROWS);
  const block: TableBlock = {
    kind: "table",
    ...(title ? { title } : {}),
    columns,
    rows: rows.slice(0, MAX_TABLE_ROWS),
    ...(sortIndex >= 0 ? { sort: { column: colNames[sortIndex] ?? "", desc } } : {}),
    ...(groupIndex >= 0 ? { groupBy: colNames[groupIndex] } : {}),
    ...(totals ? { totals } : {}),
    ...(highlight ? { highlight } : {}),
    ...(overRows > 0 ? { truncated: overRows } : {}),
  };
  return fitRows(block);
}
