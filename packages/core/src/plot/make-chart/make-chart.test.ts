import { describe, expect, it } from "vitest";
import { parseDate, parseNumber } from "./chart-table.js";
import { makeChart } from "./make-chart.js";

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

describe("make_chart coercion", () => {
  it("reads messy numbers", () => {
    expect(parseNumber("$1,234.50")?.value).toBe(1234.5);
    expect(parseNumber("12%")).toEqual({ value: 12, unit: "%" });
    expect(parseNumber("1.2k")?.value).toBe(1200);
    expect(parseNumber("(5)")?.value).toBe(-5);
    expect(parseNumber("Q1")).toBeUndefined();
  });

  it("reads common dates and leaves bare months as text", () => {
    expect(parseDate("Jan 2026")).toEqual({ iso: "2026-01-01", monthly: true });
    expect(parseDate("2026-03")?.iso).toBe("2026-03-01");
    expect(parseDate("1/15/2026")?.iso).toBe("2026-01-15");
    expect(parseDate("15 Jan 2026")?.iso).toBe("2026-01-15");
    expect(parseDate("Jan")).toBeUndefined();
  });

  it("keeps month order and infers currency from the data", () => {
    const { spec, rows } = makeChart({ type: "bar", data: wide, y: "revenue" });
    expect((spec.x as { domain: string[] }).domain).toEqual(["Jan", "Feb", "Mar"]);
    expect(spec.y?.tickFormat).toEqual({ valueFormat: "currency", currency: "USD" });
    expect(rows.map((row) => row.revenue)).toEqual([1200, 1500, 1100]);
  });
});

describe("make_chart inference", () => {
  it("picks the first text/date column for x and every numeric column for y", () => {
    const { rows, spec } = makeChart({ type: "line", data: wide });
    expect(rows).toHaveLength(6);
    expect(new Set(rows.map((row) => row.series))).toEqual(new Set(["revenue", "costs"]));
    expect(spec.x?.type).toBe("utc");
    expect(spec.color?.domain).toEqual(["revenue", "costs"]);
  });

  it("splits long data by series and shows no legend for one series", () => {
    const stacked = makeChart({
      type: "bar",
      data: long,
      x: "region",
      y: "sales",
      series: "quarter",
      stacked: true,
    });
    expect(stacked.spec.marks[0]?.type).toBe("barY");
    expect(stacked.spec.color?.domain).toEqual(["Q1", "Q2", "Q3"]);
    const single = makeChart({ type: "bar", data: wide, y: "revenue" });
    expect(single.spec.color).toBeUndefined();
  });

  it("accepts CSV text and ranks horizontal bars", () => {
    const { spec } = makeChart({ type: "horizontal_bar", data: "team,score\nA,3\nB,9\nC,5" });
    expect((spec.y as { domain: string[] }).domain).toEqual(["B", "C", "A"]);
  });

  it("groups the tail of many categories as Other", () => {
    const data = Array.from({ length: 30 }, (_, i) => ({ item: `item ${i}`, n: 30 - i }));
    const { spec, rows } = makeChart({ type: "bar", data });
    expect(rows).toHaveLength(20);
    expect(rows.at(-1)?.item).toBe("Other");
    expect(spec.subtitle).toContain("Other");
  });
});

describe("make_chart errors", () => {
  it("names the unknown column and lists the real ones", () => {
    expect(() => makeChart({ type: "bar", data: wide, y: "revenu" })).toThrow(
      /y column "revenu" is not in the data\. Available columns: month \(date\), revenue \(number\), costs \(number\)/,
    );
  });

  it("explains a text y column and an unknown type", () => {
    expect(() => makeChart({ type: "bar", data: wide, y: "month" })).toThrow(
      /holds dates, not numbers/,
    );
    expect(() => makeChart({ type: "radar", data: wide })).toThrow(/Use one of: line, area/);
  });
});
