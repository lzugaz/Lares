import type {
  DataTableColumn,
  DataTableFilter,
  DataTableRow,
  DataTableSort,
} from "@lares/contracts";
import { isEmptyTableCell } from "./table-cells.js";

type Row = Pick<DataTableRow, "values">;

function comparable(column: DataTableColumn, value: unknown): number | string | null {
  if (isEmptyTableCell(value)) return null;
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (Array.isArray(value)) return value.join(", ").toLowerCase();
  const text = String(value).toLowerCase();
  if (column.type === "number") {
    const number = Number(text);
    return Number.isFinite(number) ? number : null;
  }
  return text;
}

/** A date without a time stands for the whole day, whatever time a cell of that day has. */
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function filterTarget(column: DataTableColumn, value: unknown): number | string | null {
  if (typeof value === "boolean" || typeof value === "number") return comparable(column, value);
  if (typeof value === "string") return comparable(column, value.trim());
  return null;
}

function matches(column: DataTableColumn, filter: DataTableFilter, cell: unknown): boolean {
  if (filter.op === "empty") return isEmptyTableCell(cell);
  if (filter.op === "not_empty") return !isEmptyTableCell(cell);
  const target = filterTarget(column, filter.value);
  if (target === null) return false;
  if (filter.op === "contains") {
    const haystack = Array.isArray(cell)
      ? cell.map((item) => String(item).toLowerCase())
      : [String(cell ?? "").toLowerCase()];
    const needle = String(target);
    return Array.isArray(cell)
      ? haystack.includes(needle)
      : haystack.some((text) => text.includes(needle));
  }
  // A checkbox nobody touched is shown, and counts, as unchecked.
  const held = column.type === "checkbox" && isEmptyTableCell(cell) ? false : cell;
  const whole = comparable(column, held);
  const day = column.type === "date" && typeof target === "string" && DAY.test(target);
  const left = day && typeof whole === "string" ? whole.slice(0, 10) : whole;
  if (filter.op === "eq" || filter.op === "neq") {
    const equal = Array.isArray(cell)
      ? cell.map((item) => String(item).toLowerCase()).includes(String(target))
      : left === target;
    return filter.op === "eq" ? equal : !equal;
  }
  if (left === null || typeof left !== typeof target) return false;
  if (filter.op === "gt") return left > target;
  if (filter.op === "gte") return left >= target;
  if (filter.op === "lt") return left < target;
  return left <= target;
}

function searchText(value: unknown): string {
  if (isEmptyTableCell(value) || typeof value === "boolean") return "";
  return Array.isArray(value) ? value.join(" ") : String(value);
}

/** Empty cells sort last in either direction. */
function compareCells(
  column: DataTableColumn,
  left: unknown,
  right: unknown,
  desc: boolean,
): number {
  const a = comparable(column, left);
  const b = comparable(column, right);
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const order =
    typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b));
  return desc ? -order : order;
}

export function queryTableRows<T extends Row>(
  columns: readonly DataTableColumn[],
  rows: readonly T[],
  query: { filters?: DataTableFilter[]; sort?: DataTableSort[]; search?: string },
): T[] {
  const byId = new Map(columns.map((column) => [column.id, column]));
  const filters = (query.filters ?? []).map((filter) => {
    const column = byId.get(filter.columnId);
    if (!column) throw new Error(`This table has no column "${filter.columnId}".`);
    return { filter, column };
  });
  const sorts = (query.sort ?? []).map((sort) => {
    const column = byId.get(sort.columnId);
    if (!column) throw new Error(`This table has no column "${sort.columnId}".`);
    return { sort, column };
  });
  const needle = query.search?.toLowerCase();
  const kept = rows.filter(
    (row) =>
      filters.every(({ filter, column }) => matches(column, filter, row.values[column.id])) &&
      (!needle ||
        columns.some((column) => searchText(row.values[column.id]).toLowerCase().includes(needle))),
  );
  if (sorts.length === 0) return kept;
  return [...kept].sort((left, right) => {
    for (const { sort, column } of sorts) {
      const order = compareCells(
        column,
        left.values[column.id],
        right.values[column.id],
        sort.direction === "desc",
      );
      if (order !== 0) return order;
    }
    return 0;
  });
}
