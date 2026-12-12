import { buildPlotParts } from "@lares/core/plot";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

/** The x scale Plot chose for a built chart. */
const xDomain = (parts: ReturnType<typeof buildPlotParts>) =>
  (parts.plotted as unknown as { scale(name: string): { domain?: unknown[] } | undefined }).scale(
    "x",
  )?.domain;

describe("readable defaults", () => {
  const rows = ["Jan", "Feb", "Mar", "Apr"].map((month, index) => ({
    month: `${month} 2026`,
    series_a: 120 + index,
    series_b: 100 + index,
  }));
  const marks = ["series_a", "series_b"].flatMap((y) => [
    { type: "lineY", options: { x: "month", y } },
    { type: "dot", options: { x: "month", y } },
  ]);

  it("keeps months in row order and colors each series with a legend", () => {
    const { document } = new JSDOM("").window;
    const parts = buildPlotParts({ marks }, rows, document);
    expect(xDomain(parts)).toEqual(rows.map((row) => row.month));
    expect(parts.swatches.map((swatch) => swatch.label)).toEqual(["series_a", "series_b"]);
  });

  it("leaves ISO dates and chosen domains alone", () => {
    const { document } = new JSDOM("").window;
    const dated = rows.map((row, index) => ({ ...row, month: `2026-0${index + 1}-01` }));
    expect(xDomain(buildPlotParts({ marks }, dated, document))).toEqual(
      dated.map((row) => row.month),
    );
    const domain = ["Apr 2026", "Mar 2026", "Feb 2026", "Jan 2026"];
    const chosen = buildPlotParts({ x: { domain }, marks }, rows, document);
    expect(xDomain(chosen)).toEqual(domain);
  });
});
