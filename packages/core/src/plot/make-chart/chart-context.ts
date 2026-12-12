import type { ChartColumn, ChartTable } from "./chart-table.js";
import { dateLabel, describeColumns, findColumn, isEmptyCell } from "./chart-table.js";
import type { ValueFormat, ValueFormatKind } from "./value-format.js";

export const CHART_TYPES = [
  "line",
  "area",
  "stacked_area",
  "bar",
  "horizontal_bar",
  "grouped_bar",
  "stacked_bar",
  "percent_stacked_bar",
  "pie",
  "donut",
  "scatter",
  "histogram",
  "heatmap",
  "box",
  "combo",
  "kpi",
] as const;
type ChartType = (typeof CHART_TYPES)[number];

export type MakeChartArgs = {
  type: string;
  title?: string;
  subtitle?: string;
  data?: unknown;
  x?: string;
  y?: string | string[];
  series?: string;
  size?: string;
  value_format?: ValueFormatKind;
  currency?: string;
  stacked?: boolean;
  horizontal?: boolean;
  sort?: "none" | "asc" | "desc";
  x_label?: string;
  y_label?: string;
  annotate_last?: boolean;
};

/** One plotted value: where (x), which series (s), and how much (v). */
export type Point = { x: string | number; s: string; v: number; r?: number };

export type ChartContext = {
  args: MakeChartArgs;
  type: ChartType;
  table: ChartTable;
  xCol?: ChartColumn;
  yCols: ChartColumn[];
  sizeCol?: ChartColumn;
  seriesCol?: ChartColumn;
  /** Column names used as row fields, kept distinct from each other. */
  xName: string;
  sName: string;
  vName: string;
  points: Point[];
  /** Ordered, at most MAX_SERIES; empty entries never appear. */
  seriesNames: string[];
  format: ValueFormat;
  notes: string[];
  /** Monthly dates all in one year: labels drop the year, the axis title carries it. */
  year?: string;
};

const MAX_SERIES = 8;
export const MAX_CATEGORIES = 20;
export const OTHER = "Other";

const TYPE_ALIASES: Record<string, ChartType> = {
  column: "bar",
  columns: "bar",
  vertical_bar: "bar",
  bars: "bar",
  barchart: "bar",
  bar_chart: "bar",
  stacked_column: "stacked_bar",
  grouped_column: "grouped_bar",
  clustered_bar: "grouped_bar",
  doughnut: "donut",
  bubble: "scatter",
  scatterplot: "scatter",
  scatter_plot: "scatter",
  hist: "histogram",
  boxplot: "box",
  box_plot: "box",
  heat_map: "heatmap",
  sparkline: "kpi",
  big_number: "kpi",
  stat: "kpi",
  linechart: "line",
  line_chart: "line",
  stacked_area_chart: "stacked_area",
  pie_chart: "pie",
  hbar: "horizontal_bar",
  bar_horizontal: "horizontal_bar",
};

export function resolveChartType(raw: string | undefined): ChartType {
  const key = (raw ?? "")
    .toLowerCase()
    .trim()
    .replace(/[\s-]+/g, "_");
  const type = (CHART_TYPES as readonly string[]).includes(key)
    ? (key as ChartType)
    : TYPE_ALIASES[key];
  if (!type) {
    throw new Error(`Unknown chart type "${raw ?? ""}". Use one of: ${CHART_TYPES.join(", ")}.`);
  }
  return type;
}

function columnList(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  const items = Array.isArray(value) ? value : [value];
  return items.map((item) => String(item).trim()).filter(Boolean);
}

function resolveYColumns(table: ChartTable, requested: string[]): ChartColumn[] {
  const found: ChartColumn[] = [];
  for (const name of requested) {
    let column: ChartColumn | undefined;
    try {
      column = findColumn(table, name, "y");
    } catch (error) {
      // One string may list several columns: "revenue, cost".
      const parts = name.split(/\s*[,;|]\s*/).filter(Boolean);
      if (parts.length < 2) throw error;
      found.push(...resolveYColumns(table, parts));
      continue;
    }
    found.push(column);
  }
  return found;
}

function need(column: ChartColumn, role: string, table: ChartTable): void {
  if (column.kind === "number") return;
  throw new Error(
    `${role} column "${column.name}" holds ${column.kind === "date" ? "dates" : "text"}, not numbers. Put it in x or series and pick a numeric column for y. Available columns: ${describeColumns(table.columns)}.`,
  );
}

const uniqueName = (name: string, taken: string[]): string => {
  let candidate = name;
  while (taken.includes(candidate)) candidate = `${candidate} `;
  return candidate;
};

function roleColumns(
  type: ChartType,
  table: ChartTable,
  args: MakeChartArgs,
): Pick<ChartContext, "xCol" | "yCols" | "sizeCol" | "seriesCol"> {
  const seriesCol = args.series ? findColumn(table, args.series, "series") : undefined;
  const sizeCol = args.size ? findColumn(table, args.size, "size") : undefined;
  if (sizeCol) need(sizeCol, "size", table);
  let xCol = args.x ? findColumn(table, args.x, "x") : undefined;
  const requestedY = columnList(args.y);
  let yCols = resolveYColumns(table, requestedY);
  for (const column of yCols) need(column, "y", table);
  const taken = (column: ChartColumn) =>
    column === xCol || column === seriesCol || column === sizeCol || yCols.includes(column);
  const numeric = () => table.columns.filter((c) => c.kind === "number" && !taken(c));

  const numericX = type === "scatter" || type === "histogram";
  if (!xCol && type === "histogram" && yCols[0]) {
    xCol = yCols[0];
    yCols = [];
  }
  if (!xCol) {
    xCol = numericX
      ? table.columns.find((c) => c.kind === "number" && c !== seriesCol && !yCols.includes(c))
      : table.columns.find((c) => c.kind !== "number" && c !== seriesCol);
  }
  if (!xCol && !numericX && type !== "kpi" && type !== "box") {
    // Only numbers: the first one that looks like a year or counter can label the rows.
    const labelLike = table.columns.find(
      (c) => c.kind === "number" && c.year && c.name !== seriesCol?.name,
    );
    if (labelLike && table.columns.filter((c) => c.kind === "number").length > 1) xCol = labelLike;
  }
  if (type === "histogram") {
    if (!xCol) {
      throw new Error(
        `A histogram needs a numeric column. Available columns: ${describeColumns(table.columns)}.`,
      );
    }
    need(xCol, "x", table);
    return { xCol: undefined, yCols: [xCol], sizeCol, seriesCol };
  }
  if (type === "scatter" && xCol) need(xCol, "x", table);
  if (yCols.length === 0) {
    const free = numeric().filter((c) => !(c.year && numeric().length > 1));
    yCols = type === "scatter" ? free.slice(0, 1) : free;
    if (yCols.length === 0 && type !== "kpi") {
      throw new Error(
        `No numeric column to plot. Available columns: ${describeColumns(table.columns)}. Pass y as a column of numbers.`,
      );
    }
    if (yCols.length === 0) yCols = numeric().slice(0, 1);
  }
  if (yCols.length === 0) {
    throw new Error(
      `No numeric column found. Available columns: ${describeColumns(table.columns)}.`,
    );
  }
  if (type === "scatter" && !xCol) {
    throw new Error(
      `A scatter chart needs two numeric columns (x and y). Available columns: ${describeColumns(table.columns)}.`,
    );
  }
  return { xCol, yCols, sizeCol, seriesCol };
}

const CURRENCY_BY_SYMBOL = { $: "USD", "€": "EUR", "£": "GBP" } as const;

function pickFormat(args: MakeChartArgs, yCols: ChartColumn[]): ValueFormat {
  const unit = yCols.find((column) => column.unit)?.unit;
  const kind: ValueFormatKind =
    args.value_format ?? (unit === "%" ? "percent" : unit ? "currency" : "number");
  const currency =
    args.currency?.toUpperCase() ??
    (unit && unit !== "%" ? CURRENCY_BY_SYMBOL[unit] : undefined) ??
    "USD";
  return kind === "currency" ? { valueFormat: kind, currency } : { valueFormat: kind };
}

/** Rows to Points: wide tables (several y columns) and long tables (series column) alike. */
function toPoints(
  table: ChartTable,
  roles: ReturnType<typeof roleColumns>,
  names: Pick<ChartContext, "vName">,
  percentDivisor: number,
): Point[] {
  const { xCol, yCols, seriesCol, sizeCol } = roles;
  const points: Point[] = [];
  table.rows.forEach((row, index) => {
    const x = xCol ? row[xCol.name] : index + 1;
    if (xCol && isEmptyCell(x)) return;
    const seriesCell = seriesCol ? row[seriesCol.name] : null;
    for (const column of yCols) {
      const v = row[column.name];
      if (typeof v !== "number") continue;
      const s =
        yCols.length > 1 ? column.name : seriesCell != null ? String(seriesCell) : names.vName;
      points.push({
        x: x as string | number,
        s: yCols.length > 1 && seriesCell != null ? `${seriesCell} ${column.name}` : s,
        v: v / percentDivisor,
        ...(sizeCol && typeof row[sizeCol.name] === "number"
          ? { r: row[sizeCol.name] as number }
          : {}),
      });
    }
  });
  return points;
}

function seriesTotals(points: Point[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const point of points) totals.set(point.s, (totals.get(point.s) ?? 0) + Math.abs(point.v));
  return totals;
}

/** Keep the biggest series; fold the rest into one "Other" so colors stay distinct. */
function capSeries(points: Point[], notes: string[], sum: boolean): Point[] {
  const totals = seriesTotals(points);
  if (totals.size <= MAX_SERIES) return points;
  const keep = new Set(
    [...totals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_SERIES - 1)
      .map(([name]) => name),
  );
  notes.push(
    `Showing the ${MAX_SERIES - 1} largest of ${totals.size} series; the rest are grouped as "${OTHER}".`,
  );
  const folded = points.map((p) => (keep.has(p.s) ? p : { ...p, s: OTHER }));
  return sum ? sumPoints(folded) : folded;
}

export function sumPoints(points: Point[]): Point[] {
  const merged = new Map<string, Point>();
  for (const point of points) {
    const key = `${point.s}\u0000${typeof point.x}${point.x}`;
    const found = merged.get(key);
    if (found) found.v += point.v;
    else merged.set(key, { ...point });
  }
  return [...merged.values()];
}

export function buildContext(
  args: MakeChartArgs,
  type: ChartType,
  table: ChartTable,
): ChartContext {
  const roles = roleColumns(type, table, args);
  const format = pickFormat(args, roles.yCols);
  let percentDivisor = 1;
  if (format.valueFormat === "percent") {
    const first = roles.yCols[0];
    const max = Math.max(
      ...table.rows.flatMap((row) =>
        roles.yCols.map((c) =>
          Math.abs(typeof row[c.name] === "number" ? (row[c.name] as number) : 0),
        ),
      ),
    );
    percentDivisor = first?.unit === "%" || max > 1.5 ? 100 : 1;
  }
  const taken: string[] = [];
  const claim = (name: string) => {
    const unique = uniqueName(name, taken);
    taken.push(unique);
    return unique;
  };
  const xName = claim(roles.xCol?.name ?? "row");
  const vName = claim(roles.yCols.length === 1 ? (roles.yCols[0]?.name ?? "value") : "value");
  const sName = claim(roles.seriesCol?.name ?? "series");
  const notes: string[] = [];
  const aggregating = !["scatter", "histogram", "box", "heatmap", "kpi"].includes(type);
  let points = toPoints(table, roles, { vName }, percentDivisor);
  if (points.length === 0) {
    throw new Error(
      `No plottable rows: every value in ${roles.yCols.map((c) => `"${c.name}"`).join(", ")} is empty.`,
    );
  }
  points = capSeries(points, notes, aggregating);
  const seriesNames = [...new Set(points.map((p) => p.s))];
  const xCol = roles.xCol;
  const years = new Set(
    xCol?.kind === "date" && xCol.monthly ? points.map((p) => String(p.x).slice(0, 4)) : [],
  );
  return {
    year: years.size === 1 ? [...years][0] : undefined,
    args,
    type,
    table,
    ...roles,
    xName,
    sName,
    vName,
    points,
    seriesNames,
    format,
    notes,
  };
}

/** Category labels for bars and slices: dates read "Jan 2026", numbers as written. */
export function categoryLabel(ctx: ChartContext, x: string | number): string {
  if (ctx.xCol?.kind === "date") {
    return ctx.year
      ? (dateLabel(String(x), true).split(" ")[0] as string)
      : dateLabel(String(x), Boolean(ctx.xCol.monthly));
  }
  return String(x);
}

const ORDERED_LABEL =
  /^(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?|mon[a-z]*|tue[a-z]*|wed[a-z]*|thu[a-z]*|fri[a-z]*|sat[a-z]*|sun[a-z]*|q[1-4]\b.*|w(?:eek)?\s?\d+|\d+(?:\s*[-–]\s*\d+\+?)?\+?)$/i;

/** Months, weekdays, quarters and numbers have an order of their own; never rank those. */
export function hasNaturalOrder(ctx: ChartContext, labels: string[]): boolean {
  return ctx.xCol?.kind !== "text" || labels.every((label) => ORDERED_LABEL.test(label.trim()));
}
