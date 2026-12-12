import type { MakeChartArgs } from "@lares/core/make-chart";
import { CHART_TYPES, makeChart } from "@lares/core/make-chart";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import type { PlotSpec } from "./plot-tool.js";
import { renderPlotSpecToSvg } from "./plot-tool.js";

const wide = [
  { month: "Jan 2026", revenue: "$1,200", costs: "$800" },
  { month: "Feb 2026", revenue: "$1,500", costs: "$900" },
  { month: "Mar 2026", revenue: "$1,100", costs: "$950" },
];
const long = ["N", "S"].flatMap((region) =>
  ["Q1", "Q2", "Q3"].map((quarter, i) => ({
    region,
    quarter,
    sales: 10 + i * (region === "N" ? 3 : 5),
  })),
);
const render = (spec: PlotSpec, rows: unknown[]) =>
  renderPlotSpecToSvg(spec, rows.length ? rows : undefined, new JSDOM("").window.document);

describe("make_chart renders every type", () => {
  const cases: [string, MakeChartArgs][] = [
    ["line", { type: "line", data: wide, annotate_last: true }],
    ["area", { type: "area", data: wide }],
    ["stacked_area", { type: "stacked_area", data: wide }],
    ["bar", { type: "bar", data: wide }],
    ["horizontal_bar", { type: "horizontal_bar", data: long, x: "region", y: "sales" }],
    [
      "grouped_bar",
      { type: "grouped_bar", data: long, x: "region", y: "sales", series: "quarter" },
    ],
    [
      "stacked_bar",
      { type: "stacked_bar", data: long, x: "region", y: "sales", series: "quarter" },
    ],
    ["percent_stacked_bar", { type: "percent_stacked_bar", data: wide }],
    ["pie", { type: "pie", data: long, x: "region", y: "sales" }],
    ["donut", { type: "donut", data: long, x: "region", y: "sales" }],
    ["scatter", { type: "scatter", data: wide, x: "revenue", y: "costs", size: "costs" }],
    ["histogram", { type: "histogram", data: wide, x: "revenue" }],
    ["heatmap", { type: "heatmap", data: long, x: "quarter", series: "region", y: "sales" }],
    ["box", { type: "box", data: long, x: "region", y: "sales" }],
    ["combo", { type: "combo", data: wide }],
    ["kpi", { type: "kpi", data: wide, y: "revenue" }],
  ];

  it("covers every chart type", () => {
    expect(cases.map(([name]) => name).sort()).toEqual([...CHART_TYPES].sort());
  });

  it.each(cases)("%s", (_name, args) => {
    const { spec, rows } = makeChart(args);
    const svg = render(spec, rows);
    expect(svg).toContain("<svg");
    expect(svg).not.toContain("NaN");
  });
});
