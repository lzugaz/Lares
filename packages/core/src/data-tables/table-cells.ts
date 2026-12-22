import type { DataTableColumn, DataTableColumnType, DataTableValues } from "@lares/contracts";
import { DATA_TABLE_LIMITS } from "@lares/contracts";

const MAX_TEXT_LENGTH = 2_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

type Cell = { ok: true; value: unknown } | { ok: false; error: string };
const ok = (value: unknown): Cell => ({ ok: true, value });
const bad = (error: string): Cell => ({ ok: false, error });

export function isEmptyTableCell(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  );
}

function validDateOnly(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function matchOption(column: DataTableColumn, value: string): string | undefined {
  const wanted = value.trim().toLowerCase();
  return column.options?.find((option) => option.toLowerCase() === wanted);
}

function textCell(column: DataTableColumn, value: unknown): Cell {
  if (typeof value !== "string") return bad(`${column.name} must be text.`);
  if (column.type === "text" && value.length > MAX_TEXT_LENGTH)
    return bad(`${column.name} is longer than ${MAX_TEXT_LENGTH} characters; use long text.`);
  return ok(value);
}

function numberCell(column: DataTableColumn, value: unknown): Cell {
  const number = typeof value === "string" && value.trim() ? Number(value.trim()) : value;
  return typeof number === "number" && Number.isFinite(number)
    ? ok(number)
    : bad(`${column.name} must be a number.`);
}

function checkboxCell(column: DataTableColumn, value: unknown): Cell {
  if (typeof value === "boolean") return ok(value);
  return bad(`${column.name} must be true or false.`);
}

function dateCell(column: DataTableColumn, value: unknown): Cell {
  const text = typeof value === "string" ? value.trim() : "";
  if (DATE_ONLY.test(text) && validDateOnly(text)) return ok(text);
  if (DATE_TIME.test(text) && !Number.isNaN(Date.parse(text)))
    return ok(new Date(text).toISOString());
  return bad(`${column.name} must be a date like 2026-03-31.`);
}

function selectCell(column: DataTableColumn, value: unknown): Cell {
  const option = typeof value === "string" ? matchOption(column, value) : undefined;
  return option !== undefined
    ? ok(option)
    : bad(
        `${column.name} must be one of: ${(column.options ?? []).join(", ") || "(no options yet)"}.`,
      );
}

function multiSelectCell(column: DataTableColumn, value: unknown): Cell {
  if (!Array.isArray(value)) return bad(`${column.name} must be a list of options.`);
  const picked: string[] = [];
  for (const item of value) {
    const option = typeof item === "string" ? matchOption(column, item) : undefined;
    if (option === undefined)
      return bad(`${column.name} must only use: ${(column.options ?? []).join(", ")}.`);
    if (!picked.includes(option)) picked.push(option);
  }
  return ok(picked);
}

function urlCell(column: DataTableColumn, value: unknown): Cell {
  try {
    const url = new URL(typeof value === "string" ? value.trim() : "");
    if (url.protocol === "http:" || url.protocol === "https:") return ok((value as string).trim());
  } catch {
    // Falls through to the refusal.
  }
  return bad(`${column.name} must be an http or https link.`);
}

function emailCell(column: DataTableColumn, value: unknown): Cell {
  const text = typeof value === "string" ? value.trim() : "";
  return EMAIL.test(text) ? ok(text) : bad(`${column.name} must be an email address.`);
}

function linkCell(column: DataTableColumn, value: unknown): Cell {
  return typeof value === "string" && value.length > 0 && value.length <= 100
    ? ok(value)
    : bad(`${column.name} must be the id of a row.`);
}

const CELL_CHECKS: Record<DataTableColumnType, (column: DataTableColumn, value: unknown) => Cell> =
  {
    text: textCell,
    long_text: textCell,
    number: numberCell,
    checkbox: checkboxCell,
    date: dateCell,
    select: selectCell,
    multi_select: multiSelectCell,
    url: urlCell,
    email: emailCell,
    link: linkCell,
  };

/** The stored form of one cell. Empty values become null for every type. */
export function validateCell(column: DataTableColumn, value: unknown): Cell {
  if (isEmptyTableCell(value)) return ok(null);
  return CELL_CHECKS[column.type](column, value);
}

/** The column a key names: its id, else the one column with that name (ignoring case). */
function columnFor(columns: readonly DataTableColumn[], key: string): DataTableColumn | undefined {
  const byId = columns.find((column) => column.id === key);
  if (byId) return byId;
  const named = columns.filter((column) => column.name.toLowerCase() === key.trim().toLowerCase());
  return named.length === 1 ? named[0] : undefined;
}

export function rowBytes(values: DataTableValues): number {
  return new TextEncoder().encode(JSON.stringify(values)).length;
}

export type RowCheck = { ok: true; values: DataTableValues } | { ok: false; error: string };

/** Keys may be column ids or names. Returns only non-empty cells, keyed by column id. */
export function validateRowValues(
  columns: readonly DataTableColumn[],
  values: DataTableValues,
): RowCheck {
  const out: DataTableValues = {};
  for (const [key, raw] of Object.entries(values)) {
    const column = columnFor(columns, key);
    if (!column) return { ok: false, error: `This table has no column "${key}".` };
    const cell = validateCell(column, raw);
    if (!cell.ok) return { ok: false, error: cell.error };
    if (cell.value !== null) out[column.id] = cell.value;
  }
  if (rowBytes(out) > DATA_TABLE_LIMITS.maxRowBytes)
    return {
      ok: false,
      error: `A row can hold at most ${DATA_TABLE_LIMITS.maxRowBytes / 1024} KB.`,
    };
  return { ok: true, values: out };
}

function asText(value: unknown): unknown {
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return value;
}

function asNumber(value: unknown): unknown {
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") return Number(value.replace(/[,\s$€£]/g, ""));
  return value;
}

function asBoolean(value: unknown): unknown {
  if (typeof value === "number") return value !== 0;
  if (typeof value !== "string") return value;
  const text = value.trim().toLowerCase();
  if (["true", "yes", "y", "1", "checked"].includes(text)) return true;
  if (["false", "no", "n", "0", "unchecked"].includes(text)) return false;
  return null;
}

function asDate(value: unknown): unknown {
  if (typeof value !== "string") return null;
  if (DATE_ONLY.test(value.trim()) || DATE_TIME.test(value.trim())) return value;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString().slice(0, 10);
}

function asOptions(value: unknown, multiple: boolean): unknown {
  const items = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",").map((part) => part.trim())
      : [value];
  return multiple ? items : items[0];
}

/**
 * Converts a stored cell to another column type. A value that does not fit becomes empty, so a
 * conversion never fails halfway; callers count the cells that were lost.
 */
export function convertCell(from: DataTableColumn, to: DataTableColumn, value: unknown): unknown {
  if (isEmptyTableCell(value) || from.type === to.type) {
    const same = validateCell(to, value);
    return same.ok ? same.value : null;
  }
  let candidate: unknown = value;
  switch (to.type) {
    case "text":
    case "long_text":
      candidate = asText(value);
      break;
    case "number":
      candidate = asNumber(value);
      break;
    case "checkbox":
      candidate = asBoolean(value);
      break;
    case "date":
      candidate = asDate(value);
      break;
    case "select":
      candidate = asOptions(from.type === "multi_select" ? value : asText(value), false);
      break;
    case "multi_select":
      candidate = asOptions(from.type === "select" ? [value] : asText(value), true);
      break;
    case "url":
    case "email":
      candidate = from.type === "link" ? null : asText(value);
      break;
    case "link":
      candidate = null;
      break;
  }
  const checked = validateCell(to, candidate);
  return checked.ok ? checked.value : null;
}

/** Distinct non-empty option texts found in a column's cells, for a conversion to select. */
export function deriveOptions(cells: readonly unknown[]): string[] {
  const seen = new Set<string>();
  for (const cell of cells) {
    if (isEmptyTableCell(cell)) continue;
    const parts = Array.isArray(cell) ? cell : [asText(cell)];
    for (const part of parts)
      if (
        typeof part === "string" &&
        part.trim() &&
        part.length <= DATA_TABLE_LIMITS.maxOptionLength
      )
        seen.add(part.trim());
    if (seen.size >= DATA_TABLE_LIMITS.maxSelectOptions) break;
  }
  return [...seen].slice(0, DATA_TABLE_LIMITS.maxSelectOptions);
}
