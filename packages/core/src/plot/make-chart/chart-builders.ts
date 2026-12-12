import type { PlotMarkSpec, PlotSpec } from "../plot-spec.js";
import type { ChartContext, Point } from "./chart-context.js";
import {
  categoryLabel,
  hasNaturalOrder,
  MAX_CATEGORIES,
  OTHER,
  sumPoints,
} from "./chart-context.js";
import { dateLabel } from "./chart-table.js";
import { formatValue } from "./value-format.js";

/** Calm, colorblind-safe categorical ramp whose steps hold up on light and dark surfaces. */
const PALETTE = [
  "#257de0",
  "#f47230",
  "#00b894",
  "#f2a600",
  "#ee7fac",
  "#008a17",
  "#6a4ce2",
  "#ec4647",
];
const NEUTRAL = "#9aa0a6";
const WIDTH = 640;

type Row = Record<string, unknown>;
export type Built = { spec: PlotSpec; rows?: Row[] };

const fmt = (ctx: ChartContext, value: number, compact = false) =>
  formatValue(value, ctx.format, compact);

function colorFor(ctx: ChartContext): PlotSpec["color"] | undefined {
  const names = ctx.seriesNames;
  if (names.length < 2) return undefined;
  let next = 0;
  const range = names.map((name) =>
    name === OTHER ? NEUTRAL : (PALETTE[next++ % PALETTE.length] as string),
  );
  return { domain: names, range };
}

const isMulti = (ctx: ChartContext) => ctx.seriesNames.length > 1;
/** A series column name when several series share the chart, otherwise one flat color. */
const fillOf = (ctx: ChartContext) => (isMulti(ctx) ? ctx.sName : PALETTE[0]);

function valueScale(ctx: ChartContext, extra: Record<string, unknown> = {}) {
  return {
    grid: true,
    nice: true,
    label: ctx.args.y_label ?? null,
    tickFormat: ctx.format,
    ...extra,
  };
}

function row(ctx: ChartContext, point: Point, x: string | number = point.x, extra: Row = {}): Row {
  return {
    [ctx.xName]: x,
    ...(isMulti(ctx) ? { [ctx.sName]: point.s } : {}),
    [ctx.vName]: point.v,
    ...extra,
  };
}

/** Axis tick options that keep long or many category labels legible. */
function categoryAxis(
  ctx: ChartContext,
  labels: string[],
  width = WIDTH,
): { options: Record<string, unknown>; marginBottom: number } {
  const longest = Math.max(1, ...labels.map((label) => label.length));
  const needed = labels.length * (longest * 6.3 + 10);
  const available = width - 90;
  const label = ctx.args.x_label ?? ctx.year ?? null;
  if (needed <= available) return { options: { label }, marginBottom: label ? 44 : 32 };
  const margin = Math.min(120, 22 + longest * 4.6);
  return { options: { label, tickRotate: -40 }, marginBottom: margin + (label ? 14 : 0) };
}

/** Sum duplicate rows, fold the long tail of text categories into "Other", and order them. */
function categories(
  ctx: ChartContext,
  points: Point[],
  options: { limit?: number; defaultSort?: "none" | "desc" },
): { points: Point[]; order: string[] } {
  const isDate = ctx.xCol?.kind === "date";
  let labeled = sumPoints(points.map((p) => ({ ...p, x: categoryLabel(ctx, p.x) })));
  let order: string[];
  if (isDate) {
    const keyed = new Map<string, string>();
    for (const p of points) keyed.set(categoryLabel(ctx, p.x), String(p.x));
    order = [...keyed.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([label]) => label);
  } else {
    order = [...new Set(labeled.map((p) => String(p.x)))];
  }
  const natural = hasNaturalOrder(ctx, order);
  const totals = new Map<string, number>();
  for (const p of labeled) totals.set(String(p.x), (totals.get(String(p.x)) ?? 0) + p.v);
  const limit = options.limit ?? MAX_CATEGORIES;
  if (!natural && order.length > limit) {
    const ranked = [...order].sort((a, b) => (totals.get(b) ?? 0) - (totals.get(a) ?? 0));
    const keep = new Set(ranked.slice(0, limit - 1));
    ctx.notes.push(
      `Showing the ${limit - 1} largest of ${order.length} categories; the rest are grouped as "${OTHER}".`,
    );
    labeled = sumPoints(labeled.map((p) => (keep.has(String(p.x)) ? p : { ...p, x: OTHER })));
    order = [...order.filter((label) => keep.has(label)), OTHER];
    totals.clear();
    for (const p of labeled) totals.set(String(p.x), (totals.get(String(p.x)) ?? 0) + p.v);
  }
  const sort = ctx.args.sort ?? (natural ? "none" : (options.defaultSort ?? "none"));
  if (sort !== "none") {
    const sign = sort === "desc" ? -1 : 1;
    const tail = order.includes(OTHER) ? [OTHER] : [];
    order = [
      ...order
        .filter((label) => label !== OTHER)
        .sort((a, b) => sign * ((totals.get(a) ?? 0) - (totals.get(b) ?? 0))),
      ...tail,
    ];
  }
  return { points: labeled, order };
}

function titles(ctx: ChartContext, fallbackTitle?: string): Pick<PlotSpec, "title" | "subtitle"> {
  const subtitle = [ctx.args.subtitle, ...ctx.notes].filter(Boolean).join(" · ");
  const title = ctx.args.title ?? fallbackTitle;
  return { ...(title ? { title } : {}), ...(subtitle ? { subtitle } : {}) };
}

function timeAxis(ctx: ChartContext) {
  const label = ctx.args.x_label ?? null;
  if (ctx.xCol?.kind === "date") return { type: "utc", label };
  if (ctx.xCol?.kind === "number") {
    return { label, type: "linear", ...(ctx.xCol.year ? { tickFormat: "d" } : {}) };
  }
  return { label };
}

const byX = (a: Point, b: Point) =>
  typeof a.x === "number" && typeof b.x === "number"
    ? a.x - b.x
    : String(a.x).localeCompare(String(b.x));

/** line, area and stacked_area. */
export function buildLine(ctx: ChartContext, kind: "line" | "area" | "stacked_area"): Built {
  const ordered = ctx.xCol?.kind === "text" || !ctx.xCol;
  const points = ordered ? ctx.points : [...ctx.points].sort(byX);
  const multi = isMulti(ctx);
  const stacked =
    kind === "stacked_area" || (kind === "area" && multi && ctx.args.stacked !== false);
  const rows = points.map((p) => row(ctx, p));
  const color = multi ? ctx.sName : PALETTE[0];
  const marks: PlotMarkSpec[] = [];
  if (kind !== "line") {
    marks.push({
      type: "areaY",
      options: {
        x: ctx.xName,
        y: ctx.vName,
        fill: color,
        fillOpacity: stacked ? 0.85 : 0.2,
        ...(stacked ? { insetTop: 0 } : {}),
      },
    });
  }
  if (!stacked) {
    marks.push({
      type: "lineY",
      options: {
        x: ctx.xName,
        y: ctx.vName,
        stroke: color,
        strokeWidth: 2.25,
        tip: kind === "line",
      },
    });
  }
  const perSeries = points.length / Math.max(1, ctx.seriesNames.length);
  if (kind === "line" && perSeries <= 14) {
    marks.push({
      type: "dot",
      options: { x: ctx.xName, y: ctx.vName, fill: color, r: 3, tip: false },
    });
  }
  let marginRight = 20;
  if (ctx.args.annotate_last && !stacked) {
    const last = ctx.seriesNames.map((name) => {
      const mine = points.filter((p) => p.s === name);
      return mine[mine.length - 1] as Point;
    });
    const labels = last.map((p) => (multi ? `${p.s} ${fmt(ctx, p.v, true)}` : fmt(ctx, p.v, true)));
    marginRight = Math.min(180, 24 + Math.max(...labels.map((l) => l.length)) * 6.4);
    marks.push({
      type: "text",
      data: last.map((p, index) => row(ctx, p, p.x, { _label: labels[index] })),
      options: {
        x: ctx.xName,
        y: ctx.vName,
        text: "_label",
        dx: 8,
        textAnchor: "start",
        fontSize: 11,
        fontWeight: 600,
      },
    });
  }
  const text = ctx.xCol?.kind === "text";
  const axis = text
    ? categoryAxis(ctx, [...new Set(points.map((p) => String(p.x)))])
    : { options: {}, marginBottom: 32 };
  return {
    spec: {
      ...titles(ctx),
      width: WIDTH,
      height: 340,
      marginRight,
      marginBottom: axis.marginBottom,
      x: text
        ? { type: "point", domain: [...new Set(points.map((p) => p.x))], ...axis.options }
        : { ...timeAxis(ctx), ...axis.options },
      y: valueScale(ctx, { zero: kind !== "line" }),
      ...(colorFor(ctx) ? { color: colorFor(ctx) } : {}),
      marks: [
        ...marks,
        ...(kind !== "line" ? [{ type: "ruleY", data: [0], options: { strokeOpacity: 0.3 } }] : []),
      ],
    },
    rows,
  };
}

type BarMode = "single" | "grouped" | "stacked" | "percent";

/** bar, horizontal_bar, grouped_bar, stacked_bar, percent_stacked_bar. */
export function buildBar(ctx: ChartContext, mode: BarMode, horizontal: boolean): Built {
  let { points, order } = categories(ctx, ctx.points, {
    defaultSort: horizontal ? "desc" : "none",
  });
  if (mode === "percent") {
    const totals = new Map<string, number>();
    for (const p of points) totals.set(String(p.x), (totals.get(String(p.x)) ?? 0) + p.v);
    points = points.map((p) => ({ ...p, v: p.v / (totals.get(String(p.x)) || 1) }));
  }
  const multi = isMulti(ctx);
  const names = ctx.seriesNames;
  const format = mode === "percent" ? { valueFormat: "percent" as const } : ctx.format;
  const labelOf = (v: number) => formatValue(v, format, true);
  const rows = points.map((p) => row(ctx, p, p.x, { _label: labelOf(p.v) }));
  const ax = horizontal
    ? { cat: "y", val: "x", facet: "fy", sub: "y", mark: "barX" }
    : { cat: "x", val: "y", facet: "fx", sub: "x", mark: "barY" };
  const grouped = mode === "grouped" && multi;
  const catChannel = grouped ? ax.facet : ax.cat;
  const bar: Record<string, unknown> = {
    [catChannel]: ctx.xName,
    [ax.val]: ctx.vName,
    fill: fillOf(ctx),
    ...(grouped ? { [ax.sub]: ctx.sName } : {}),
    ...(mode === "stacked" || mode === "percent"
      ? { insetTop: 0.5, insetBottom: 0.5, insetLeft: 0.5, insetRight: 0.5 }
      : { rx: 2 }),
  };
  const marks: PlotMarkSpec[] = [{ type: ax.mark, options: bar }];
  const showValues = order.length <= 12 && mode !== "percent";
  if (showValues) {
    const stackedTotals = mode === "stacked" && multi;
    let labelRows: Row[] = rows;
    if (stackedTotals) {
      labelRows = order.map((label) => {
        const total = points.filter((p) => p.x === label).reduce((sum, p) => sum + p.v, 0);
        return { [ctx.xName]: label, [ctx.vName]: total, _label: labelOf(total) };
      });
    }
    marks.push({
      type: "text",
      data: labelRows,
      options: {
        [catChannel]: ctx.xName,
        [ax.val]: ctx.vName,
        ...(grouped ? { [ax.sub]: ctx.sName } : {}),
        text: "_label",
        fontSize: 11,
        ...(horizontal ? { dx: 5, textAnchor: "start" } : { dy: -5, lineAnchor: "bottom" }),
      },
    });
  }
  const width = WIDTH;
  const axis = horizontal ? undefined : categoryAxis(ctx, order, width);
  const longest = Math.max(1, ...order.map((label) => label.length));
  const height = horizontal
    ? Math.min(720, Math.max(220, 70 + order.length * (grouped ? names.length * 18 + 12 : 30)))
    : 360;
  const categoryScale = {
    domain: order,
    ...(horizontal ? { label: ctx.args.x_label ?? null } : axis?.options),
    padding: grouped ? 0.25 : 0.22,
  };
  const scales: Record<string, unknown> = grouped
    ? {
        [ax.facet]: categoryScale,
        [ax.sub]: { axis: null, domain: names, padding: 0.08 },
      }
    : { [ax.cat]: categoryScale };
  scales[ax.val] = valueScale(ctx, {
    zero: true,
    tickFormat: format,
    ...(mode === "percent" ? { domain: [0, 1] } : {}),
    ...(showValues && !horizontal ? { insetTop: 14 } : {}),
    ...(showValues && horizontal ? { insetRight: 36 } : {}),
  });
  return {
    spec: {
      ...titles(ctx),
      width,
      height,
      marginLeft: horizontal ? Math.min(240, 16 + longest * 6.4) : 58,
      marginRight: horizontal && showValues ? 56 : 24,
      marginTop: 18,
      marginBottom: horizontal ? 36 : (axis?.marginBottom ?? 36),
      ...scales,
      ...(colorFor(ctx) ? { color: colorFor(ctx) } : {}),
      marks,
    },
    rows,
  };
}

/** pie and donut. */
export function buildPie(ctx: ChartContext, donut: boolean): Built {
  const { points, order } = categories(ctx, ctx.points, { limit: 8, defaultSort: "desc" });
  const totalValue = points.reduce((sum, p) => sum + Math.max(0, p.v), 0);
  const rows = order.map((label) => {
    const v = points.filter((p) => p.x === label).reduce((sum, p) => sum + Math.max(0, p.v), 0);
    const share = totalValue > 0 ? v / totalValue : 0;
    const pct = `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%`;
    return {
      [ctx.xName]: label,
      [ctx.vName]: v,
      _label: pct,
      _tip: `${label}: ${fmt(ctx, v)} (${pct})`,
    };
  });
  let next = 0;
  const range = order.map((label) =>
    label === OTHER ? NEUTRAL : (PALETTE[next++ % PALETTE.length] as string),
  );
  return {
    spec: {
      ...titles(ctx),
      width: WIDTH,
      height: 400,
      marginTop: 56,
      marginBottom: 56,
      marginLeft: 56,
      marginRight: 56,
      x: { axis: null },
      y: { axis: null },
      color: { domain: order, range },
      marks: [
        {
          type: "arc",
          options: {
            value: ctx.vName,
            fill: ctx.xName,
            label: "_label",
            title: "_tip",
            tip: false,
            innerRadius: donut ? 0.6 : 0,
            ...(donut ? { centerText: fmt(ctx, totalValue, true), centerSubtext: "Total" } : {}),
          },
        },
      ],
    },
    rows,
  };
}

/** scatter, and bubble when a size column is given. */
export function buildScatter(ctx: ChartContext): Built {
  const multi = isMulti(ctx);
  const sizeName = ctx.sizeCol ? ctx.sizeCol.name : undefined;
  const rows = ctx.points.map((p) => ({
    ...row(ctx, p),
    ...(sizeName && p.r !== undefined ? { [sizeName]: p.r } : {}),
  }));
  const color = multi ? ctx.sName : PALETTE[0];
  const xFormat = ctx.xCol?.year ? "d" : { valueFormat: "number" };
  return {
    spec: {
      ...titles(ctx),
      width: WIDTH,
      height: 380,
      marginLeft: 58,
      grid: true,
      x: {
        ...timeAxis(ctx),
        inset: 12,
        grid: true,
        nice: true,
        label: ctx.args.x_label ?? ctx.xCol?.name,
        tickFormat: xFormat,
      },
      y: valueScale(ctx, { inset: 12, label: ctx.args.y_label ?? ctx.vName }),
      ...(sizeName ? { r: { range: [3, 20] } } : {}),
      ...(colorFor(ctx) ? { color: colorFor(ctx) } : {}),
      marks: [
        {
          type: "dot",
          options: {
            x: ctx.xName,
            y: ctx.vName,
            fill: color,
            stroke: color,
            fillOpacity: 0.55,
            strokeWidth: 1.5,
            r: sizeName ?? 4.5,
            tip: true,
          },
        },
      ],
    },
    rows,
  };
}

export function buildHistogram(ctx: ChartContext): Built {
  const multi = isMulti(ctx);
  const rows = ctx.points.map((p) => ({
    [ctx.vName]: p.v,
    ...(multi ? { [ctx.sName]: p.s } : {}),
  }));
  return {
    spec: {
      ...titles(ctx),
      width: WIDTH,
      height: 340,
      marginLeft: 50,
      x: {
        label: ctx.args.x_label ?? ctx.vName,
        tickFormat: ctx.format.valueFormat === "number" ? { valueFormat: "number" } : ctx.format,
      },
      y: { grid: true, label: ctx.args.y_label ?? "Count", zero: true },
      ...(colorFor(ctx) ? { color: colorFor(ctx) } : {}),
      marks: [
        {
          type: "rectY",
          transform: { name: "binX", outputs: { y: "count" } },
          options: {
            x: ctx.vName,
            fill: multi ? ctx.sName : PALETTE[0],
            insetLeft: 0.5,
            insetRight: 0.5,
            thresholds: 14,
            tip: true,
          },
        },
      ],
    },
    rows,
  };
}

export function buildBox(ctx: ChartContext): Built {
  const multi = isMulti(ctx);
  const groupOf = (p: Point) => (ctx.xCol ? categoryLabel(ctx, p.x) : multi ? p.s : undefined);
  const rows = ctx.points.map((p) => {
    const group = groupOf(p);
    return { ...(group !== undefined ? { [ctx.xName]: group } : {}), [ctx.vName]: p.v };
  });
  const groups = [...new Set(ctx.points.map(groupOf).filter((g) => g !== undefined))] as string[];
  const axis = categoryAxis(ctx, groups);
  return {
    spec: {
      ...titles(ctx),
      width: WIDTH,
      height: 360,
      marginLeft: 58,
      marginBottom: axis.marginBottom,
      x: groups.length ? { domain: groups, ...axis.options } : { axis: null },
      y: valueScale(ctx, { zero: false }),
      marks: [
        {
          type: "boxY",
          options: {
            ...(groups.length ? { x: ctx.xName } : {}),
            y: ctx.vName,
            fill: PALETTE[0],
            fillOpacity: 0.3,
            stroke: PALETTE[0],
            strokeWidth: 1.5,
          },
        },
      ],
    },
    rows,
  };
}

export function buildHeatmap(ctx: ChartContext): Built {
  const { points, order: columns } = categories(ctx, ctx.points, {});
  const lines = ctx.seriesNames;
  const values = points.map((p) => p.v);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const rows = points.map((p) => ({
    [ctx.xName]: p.x,
    [ctx.sName]: p.s,
    [ctx.vName]: p.v,
    _label: fmt(ctx, p.v, true),
  }));
  const marks: PlotMarkSpec[] = [
    {
      type: "cell",
      options: {
        x: ctx.xName,
        y: ctx.sName,
        fill: PALETTE[0],
        fillOpacity: ctx.vName,
        inset: 1,
        rx: 3,
        tip: true,
      },
    },
  ];
  if (rows.length <= 80) {
    const cut = min + (max - min) * 0.55;
    const label = (data: Row[], fill: string) => ({
      type: "text",
      data,
      options: { x: ctx.xName, y: ctx.sName, text: "_label", fill, fontSize: 11, tip: false },
    });
    marks.push(
      label(
        rows.filter((r) => (r[ctx.vName] as number) < cut),
        "currentColor",
      ),
      label(
        rows.filter((r) => (r[ctx.vName] as number) >= cut),
        "#ffffff",
      ),
    );
  }
  const axis = categoryAxis(ctx, columns);
  const longest = Math.max(1, ...lines.map((l) => l.length));
  return {
    spec: {
      ...titles(ctx),
      width: WIDTH,
      height: Math.min(640, Math.max(200, 80 + lines.length * 34)),
      marginLeft: Math.min(200, 18 + longest * 6.4),
      marginBottom: axis.marginBottom,
      x: { domain: columns, ...axis.options, axis: "bottom", padding: 0 },
      y: { domain: lines, label: ctx.args.y_label ?? null, padding: 0 },
      opacity: { range: [0.08, 1], domain: [min, max] },
      marks,
    },
    rows,
  };
}

/** Bars for the first series, lines for the rest, on one shared value axis. */
export function buildCombo(ctx: ChartContext): Built {
  const { points, order } = categories(ctx, ctx.points, {});
  const [barSeries, ...lineSeries] = ctx.seriesNames;
  const rowsFor = (names: string[]) =>
    points
      .filter((p) => names.includes(p.s))
      .map((p) => ({ [ctx.xName]: p.x, [ctx.sName]: p.s, [ctx.vName]: p.v }));
  const axis = categoryAxis(ctx, order);
  const lineRows = rowsFor(lineSeries);
  const showValues = order.length <= 12;
  return {
    spec: {
      ...titles(ctx),
      width: WIDTH,
      height: 360,
      marginLeft: 58,
      marginBottom: axis.marginBottom,
      x: { domain: order, ...axis.options, padding: 0.25 },
      y: valueScale(ctx, { zero: true }),
      ...(colorFor(ctx) ? { color: colorFor(ctx) } : {}),
      marks: [
        {
          type: "barY",
          data: rowsFor([barSeries as string]),
          options: { x: ctx.xName, y: ctx.vName, fill: ctx.sName, rx: 2, fillOpacity: 0.85 },
        },
        {
          type: "lineY",
          data: lineRows,
          options: { x: ctx.xName, y: ctx.vName, stroke: ctx.sName, strokeWidth: 2.5, tip: false },
        },
        {
          type: "dot",
          data: lineRows,
          options: { x: ctx.xName, y: ctx.vName, fill: ctx.sName, r: 3.5, tip: true },
        },
        ...(showValues
          ? [
              {
                type: "text",
                data: rowsFor([barSeries as string]).map((r) => ({
                  ...r,
                  _label: fmt(ctx, r[ctx.vName] as number, true),
                })),
                options: {
                  x: ctx.xName,
                  y: ctx.vName,
                  text: "_label",
                  dy: -5,
                  lineAnchor: "bottom",
                  fontSize: 11,
                  tip: false,
                },
              },
            ]
          : []),
      ],
    },
  };
}

/** A big number, its change from the previous value, and a small trend line. */
export function buildKpi(ctx: ChartContext): Built {
  const name = ctx.seriesNames[0] as string;
  const mine = ctx.points.filter((p) => p.s === name);
  const trend = ctx.xCol?.kind === "text" || !ctx.xCol ? mine : [...mine].sort(byX);
  const last = trend[trend.length - 1] as Point;
  const previous = trend[trend.length - 2];
  let delta = "";
  if (previous) {
    const diff = last.v - previous.v;
    const arrow = diff > 0 ? "▲" : diff < 0 ? "▼" : "▬";
    const sign = diff > 0 ? "+" : diff < 0 ? "-" : "";
    const pct =
      previous.v !== 0 ? ` (${sign}${Math.abs((diff / previous.v) * 100).toFixed(1)}%)` : "";
    const against =
      ctx.xCol?.kind === "date"
        ? dateLabel(String(previous.x), Boolean(ctx.xCol.monthly))
        : String(previous.x);
    const amount =
      ctx.format.valueFormat === "percent"
        ? `${sign}${Math.abs(diff * 100).toFixed(1)} pts`
        : `${sign}${fmt(ctx, Math.abs(diff), true)}`;
    delta = `${arrow} ${amount}${ctx.format.valueFormat === "percent" ? "" : pct} vs ${against}`;
  }
  const time = ctx.xCol?.kind === "date";
  const rows = trend.map((p, index) => ({
    [ctx.xName]: time || ctx.xCol?.kind === "number" ? p.x : index + 1,
    [ctx.vName]: p.v,
  }));
  const headline = [{ _big: fmt(ctx, last.v, Math.abs(last.v) >= 1e6), _delta: delta }];
  return {
    spec: {
      ...titles(ctx, name),
      width: WIDTH,
      height: 200,
      marginTop: 84,
      marginBottom: 14,
      marginLeft: 8,
      marginRight: 12,
      x: { axis: null, ...(time ? { type: "utc" } : {}) },
      y: { axis: null, nice: false },
      marks: [
        {
          type: "areaY",
          options: { x: ctx.xName, y: ctx.vName, fill: PALETTE[0], fillOpacity: 0.14 },
        },
        {
          type: "lineY",
          options: { x: ctx.xName, y: ctx.vName, stroke: PALETTE[0], strokeWidth: 2, tip: false },
        },
        {
          type: "dot",
          data: rows.slice(-1),
          options: { x: ctx.xName, y: ctx.vName, fill: PALETTE[0], r: 4, tip: false },
        },
        {
          type: "text",
          data: headline,
          options: {
            text: "_big",
            frameAnchor: "top-left",
            lineAnchor: "top",
            dy: -78,
            fontSize: 40,
            fontWeight: 700,
            tip: false,
          },
        },
        ...(delta
          ? [
              {
                type: "text",
                data: headline,
                options: {
                  text: "_delta",
                  frameAnchor: "top-left",
                  lineAnchor: "top",
                  dy: -26,
                  fontSize: 13,
                  fillOpacity: 0.7,
                  tip: false,
                },
              },
            ]
          : []),
      ],
    },
    rows,
  };
}
