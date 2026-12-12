import type { PlotSpec } from "../plot-spec.js";
import type { Built } from "./chart-builders.js";
import {
  buildBar,
  buildBox,
  buildCombo,
  buildHeatmap,
  buildHistogram,
  buildKpi,
  buildLine,
  buildPie,
  buildScatter,
} from "./chart-builders.js";
import type { MakeChartArgs } from "./chart-context.js";
import { buildContext, resolveChartType } from "./chart-context.js";
import { buildTable } from "./chart-table.js";

export { CHART_TYPES, type MakeChartArgs } from "./chart-context.js";

type MadeChart = { spec: PlotSpec; rows: Record<string, unknown>[] };

/**
 * Compile the flat make_chart arguments into a PlotSpec plus the rows it plots.
 * Every mistake a model can fix names the column or choice at fault.
 */
export function makeChart(args: MakeChartArgs): MadeChart {
  const type = resolveChartType(args.type);
  if (args.data === undefined || args.data === null || args.data === "") {
    throw new Error("Pass the data: rows as objects, CSV/TSV text, or data_path to a file.");
  }
  const table = buildTable(args.data);
  const ctx = buildContext(args, type, table);
  const multi = ctx.seriesNames.length > 1;
  const barMode = !multi ? "single" : args.stacked ? "stacked" : "grouped";
  let built: Built;
  switch (type) {
    case "line":
    case "area":
    case "stacked_area":
      built = buildLine(ctx, type);
      break;
    case "bar":
      built = buildBar(ctx, barMode, args.horizontal === true);
      break;
    case "horizontal_bar":
      built = buildBar(ctx, barMode, true);
      break;
    case "grouped_bar":
      built = buildBar(ctx, multi ? "grouped" : "single", args.horizontal === true);
      break;
    case "stacked_bar":
      built = buildBar(ctx, multi ? "stacked" : "single", args.horizontal === true);
      break;
    case "percent_stacked_bar":
      built = buildBar(ctx, "percent", args.horizontal === true);
      break;
    case "pie":
    case "donut":
      built = buildPie(ctx, type === "donut");
      break;
    case "scatter":
      built = buildScatter(ctx);
      break;
    case "histogram":
      built = buildHistogram(ctx);
      break;
    case "heatmap":
      built = buildHeatmap(ctx);
      break;
    case "box":
      built = buildBox(ctx);
      break;
    case "combo":
      built = buildCombo(ctx);
      break;
    case "kpi":
      built = buildKpi(ctx);
      break;
  }
  return { spec: built.spec, rows: built.rows ?? [] };
}
