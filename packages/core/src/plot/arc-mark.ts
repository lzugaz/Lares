import * as Plot from "@observablehq/plot";

/**
 * Plot has no arc mark, so pie and donut slices are a small custom mark.
 * Options name columns of the rows: `value` (slice size), `fill` (category, drawn from the
 * color scale so the legend works), `label` (text outside the slice) and `title` (hover text).
 */
type ArcOptions = {
  value?: string;
  fill?: string;
  label?: string;
  title?: string;
  /** Hole radius as a share of the outer radius; 0 draws a pie. */
  innerRadius?: number;
  centerText?: string;
  centerSubtext?: string;
};

type Row = Record<string, unknown>;

const SVG = "http://www.w3.org/2000/svg";
const GAP = 0.014;

function point(cx: number, cy: number, radius: number, angle: number): [number, number] {
  return [cx + radius * Math.sin(angle), cy - radius * Math.cos(angle)];
}

function slicePath(
  cx: number,
  cy: number,
  outer: number,
  inner: number,
  start: number,
  end: number,
): string {
  const large = end - start > Math.PI ? 1 : 0;
  const [x0, y0] = point(cx, cy, outer, start);
  const [x1, y1] = point(cx, cy, outer, end);
  const fmt = (n: number) => n.toFixed(2);
  if (inner <= 0) {
    return `M${fmt(cx)},${fmt(cy)}L${fmt(x0)},${fmt(y0)}A${fmt(outer)},${fmt(outer)} 0 ${large} 1 ${fmt(x1)},${fmt(y1)}Z`;
  }
  const [x2, y2] = point(cx, cy, inner, end);
  const [x3, y3] = point(cx, cy, inner, start);
  return `M${fmt(x0)},${fmt(y0)}A${fmt(outer)},${fmt(outer)} 0 ${large} 1 ${fmt(x1)},${fmt(y1)}L${fmt(x2)},${fmt(y2)}A${fmt(inner)},${fmt(inner)} 0 ${large} 0 ${fmt(x3)},${fmt(y3)}Z`;
}

class ArcMark extends Plot.Mark {
  constructor(
    private readonly rows: Row[],
    private readonly options: ArcOptions,
  ) {
    super(
      rows,
      {
        fill: {
          value: rows.map((row) => row[options.fill ?? ""]),
          scale: "color",
          optional: true,
        },
      },
      {},
      {},
    );
  }

  // Plot's render signature is loosely typed; the arguments used here are documented in its guide.
  render(
    index: number[],
    _scales: unknown,
    channels: Record<string, ArrayLike<unknown>>,
    dimensions: {
      width: number;
      height: number;
      marginLeft: number;
      marginTop: number;
      marginRight: number;
      marginBottom: number;
    },
    context: { document: Document },
  ) {
    const { document } = context;
    const { value = "value", label, title, innerRadius = 0 } = this.options;
    const innerWidth = dimensions.width - dimensions.marginLeft - dimensions.marginRight;
    const innerHeight = dimensions.height - dimensions.marginTop - dimensions.marginBottom;
    const cx = dimensions.marginLeft + innerWidth / 2;
    const cy = dimensions.marginTop + innerHeight / 2;
    const outer = Math.max(10, Math.min(innerWidth, innerHeight) / 2);
    const inner = outer * innerRadius;
    const group = document.createElementNS(SVG, "g");
    const total = index.reduce(
      (sum, i) => sum + Math.max(0, Number(this.rows[i]?.[value]) || 0),
      0,
    );
    if (total <= 0) return group;
    let angle = 0;
    for (const i of index) {
      const row = this.rows[i] as Row;
      const size = Math.max(0, Number(row[value]) || 0);
      if (size === 0) continue;
      const sweep = (size / total) * Math.PI * 2;
      const gap = Math.min(GAP, sweep / 4);
      const share = Math.min(sweep, Math.PI * 2 - 0.0001);
      const path = document.createElementNS(SVG, "path");
      path.setAttribute(
        "d",
        slicePath(cx, cy, outer, inner, angle + gap / 2, angle + share - gap / 2),
      );
      path.setAttribute("fill", String(channels.fill?.[i] ?? "currentColor"));
      if (title) {
        const text = document.createElementNS(SVG, "title");
        text.textContent = String(row[title] ?? "");
        path.append(text);
      }
      group.append(path);
      if (label && sweep > 0.2) {
        const mid = angle + sweep / 2;
        const [lx, ly] = point(cx, cy, outer + 8, mid);
        const text = document.createElementNS(SVG, "text");
        text.setAttribute("x", lx.toFixed(2));
        text.setAttribute("y", (ly + 4).toFixed(2));
        text.setAttribute("text-anchor", Math.sin(mid) >= 0 ? "start" : "end");
        text.setAttribute("font-size", "12");
        text.setAttribute("fill", "currentColor");
        text.textContent = String(row[label] ?? "");
        group.append(text);
      }
      angle += sweep;
    }
    if (this.options.centerText && inner > 0) {
      const big = document.createElementNS(SVG, "text");
      big.setAttribute("x", cx.toFixed(2));
      big.setAttribute("y", (cy + (this.options.centerSubtext ? 2 : 8)).toFixed(2));
      big.setAttribute("text-anchor", "middle");
      big.setAttribute("font-size", String(Math.max(14, Math.min(28, inner / 3))));
      big.setAttribute("font-weight", "600");
      big.setAttribute("fill", "currentColor");
      big.textContent = this.options.centerText;
      group.append(big);
      if (this.options.centerSubtext) {
        const small = document.createElementNS(SVG, "text");
        small.setAttribute("x", cx.toFixed(2));
        small.setAttribute("y", (cy + 20).toFixed(2));
        small.setAttribute("text-anchor", "middle");
        small.setAttribute("font-size", "12");
        small.setAttribute("fill", "currentColor");
        small.setAttribute("fill-opacity", "0.65");
        small.textContent = this.options.centerSubtext;
        group.append(small);
      }
    }
    return group;
  }
}

export function arc(data: unknown, options: Record<string, unknown>): Plot.Markish {
  // A tip option would make Plot look for x/y channels this mark does not have.
  const { tip: _tip, ...arcOptions } = options;
  return new ArcMark(data as Row[], arcOptions as ArcOptions) as unknown as Plot.Markish;
}
