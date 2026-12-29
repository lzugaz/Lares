import { describe, expect, it } from "vitest";
import { buildTable, TableInputError } from "./table-build.js";
import {
  cellTone,
  clipCellText,
  formatCell,
  hasCutCells,
  sortTableRows,
  tableToDelimited,
  tableTotals,
} from "./table-view.js";

const rows = [
  {
    Region: "North",
    Revenue: "$1,200",
    Growth: "12%",
    Closed: "2024-03-05",
    Site: "https://acme.test/n",
    Won: "yes",
  },
  {
    Region: "South",
    Revenue: "$950.50",
    Growth: "-3.5%",
    Closed: "2024-01-20",
    Site: "https://acme.test/s",
    Won: "no",
  },
  {
    Region: "East",
    Revenue: "$20",
    Growth: "4%",
    Closed: "2023-12-31",
    Site: "https://acme.test/e",
    Won: "yes",
  },
];

const formats = (block: ReturnType<typeof buildTable>) =>
  Object.fromEntries(block.columns.map((c) => [c.name, c.format]));

describe("buildTable input forms", () => {
  const expected = {
    Region: "text",
    Revenue: "currency",
    Growth: "percent",
    Closed: "date",
    Site: "link",
    Won: "boolean",
  };

  it("reads row objects and infers each column's type", () => {
    const block = buildTable({ data: rows });
    expect(formats(block)).toEqual(expected);
    expect(block.rows[0]).toEqual(["North", 1200, 12, "2024-03-05", "https://acme.test/n", true]);
    expect(block.columns[1]).toMatchObject({ currency: "USD", decimals: 2 });
  });

  it("reads arrays of arrays with a header row", () => {
    const block = buildTable({
      data: [
        ["Name", "Qty"],
        ["a", 1],
        ["b", 2.5],
      ],
    });
    expect(block.columns.map((c) => c.format)).toEqual(["text", "number"]);
    expect(block.columns[1]?.decimals).toBe(1);
  });

  it("reads CSV, TSV and markdown text, and a JSON string", () => {
    const csv = buildTable({ data: 'Name,Note\n"Ann, B",hi\nCy,"say ""yo"""\n' });
    expect(csv.rows).toEqual([
      ["Ann, B", "hi"],
      ["Cy", 'say "yo"'],
    ]);
    expect(buildTable({ data: "a\tb\n1\t2\n3\t4" }).rows).toEqual([
      [1, 2],
      [3, 4],
    ]);
    const md = buildTable({ data: "| Item | Price |\n|---|---:|\n| Tea | $3 |\n| Cake | $4.50 |" });
    expect(md.columns.map((c) => c.format)).toEqual(["text", "currency"]);
    expect(md.rows).toEqual([
      ["Tea", 3],
      ["Cake", 4.5],
    ]);
    expect(buildTable({ data: '[{"a":1},{"a":2}]' }).rows).toEqual([[1], [2]]);
  });

  it("names the available columns when one is unknown", () => {
    expect(() => buildTable({ data: rows, columns: ["Region", "Rev"] })).toThrow(
      'Unknown column "Rev" in columns. Available columns: "Region", "Revenue", "Growth", "Closed", "Site", "Won".',
    );
    expect(() => buildTable({ data: rows, sort_by: "x" })).toThrow(TableInputError);
  });

  it("lets columns pick, order, relabel and override the format", () => {
    const block = buildTable({
      data: rows,
      columns: [{ name: "revenue", label: "Sales", format: "number", decimals: 0 }, "Region"],
    });
    expect(block.columns).toEqual([
      { name: "Revenue", label: "Sales", format: "number", decimals: 0 },
      { name: "Region", label: "Region", format: "text" },
    ]);
  });

  it("keeps identifiers and codes as text, and pads ragged or duplicate headers", () => {
    const block = buildTable({
      data: [
        ["Year", "ZIP", "", "Year"],
        [2024, "02134", 1, 2],
      ],
    });
    expect(block.columns.map((c) => [c.name, c.format])).toEqual([
      ["Year", "text"],
      ["ZIP", "text"],
      ["Column 3", "number"],
      ["Year (2)", "text"],
    ]);
  });

  it("scales fractions in an explicit percent column", () => {
    const block = buildTable({
      data: [{ r: 0.12 }, { r: 0.5 }],
      columns: [{ name: "r", format: "percent" }],
    });
    expect(block.rows).toEqual([[12], [50]]);
  });

  it("truncates past the row limit and says how many were left out", () => {
    const block = buildTable({ data: Array.from({ length: 5_003 }, (_, i) => ({ n: i })) });
    expect(block.rows).toHaveLength(5_000);
    expect(block.truncated).toBe(3);
  });
});

describe("sorting, totals, highlight and export", () => {
  const block = buildTable({ data: rows });
  const [region, revenue, growth, closed] = [0, 1, 2, 3];

  it("sorts numbers and dates by value, empty cells last either way", () => {
    const sorted = (index: number, desc: boolean) =>
      sortTableRows(block.rows, block.columns, index, desc).map((row) => row[region]);
    expect(sorted(revenue, false)).toEqual(["East", "South", "North"]);
    expect(sorted(revenue, true)).toEqual(["North", "South", "East"]);
    expect(sorted(closed, false)).toEqual(["East", "South", "North"]);
    const mixed = buildTable({
      data: [
        { k: 1, v: 10 },
        { k: 2, v: "n/a" },
        { k: 3, v: 9 },
        { k: 4, v: "x" },
      ],
      columns: ["k", { name: "v", format: "number" }],
    });
    const order = (desc: boolean) =>
      sortTableRows(mixed.rows, mixed.columns, 1, desc).map((row) => row[1]);
    expect(order(false)).toEqual([9, 10, "x", null]);
    expect(order(true)).toEqual(["x", 10, 9, null]);
  });

  it("presorts and groups as asked", () => {
    expect(
      buildTable({ data: rows, sort_by: "Revenue", sort_desc: true }).rows.map((r) => r[0]),
    ).toEqual(["North", "South", "East"]);
    const grouped = buildTable({ data: rows, sort_by: "Region", group_by: "Won" });
    expect(grouped.rows.map((r) => r[0])).toEqual(["East", "North", "South"]);
  });

  it("totals sum and average the numeric columns only", () => {
    const withTotals = buildTable({
      data: rows,
      totals: ["Revenue", { column: "Growth", op: "avg" }],
    });
    expect(tableTotals(withTotals.columns, withTotals.rows, withTotals.totals ?? [])).toEqual([
      null,
      2170.5,
      4.16666667,
      null,
      null,
      null,
    ]);
    expect(() => buildTable({ data: rows, totals: ["Region"] })).toThrow(
      /Numeric columns: "Revenue", "Growth"/,
    );
  });

  it("tones the first rule a cell meets", () => {
    const toned = buildTable({
      data: rows,
      highlight: [
        { column: "Growth", op: "<", value: 0, tone: "bad" },
        { column: "Growth", op: ">=", value: "10%", tone: "good" },
        { column: "Closed", op: "<", value: "2024-01-01", tone: "neutral" },
      ],
    });
    const tone = (row: number, col: number) =>
      cellTone(toned.rows[row]?.[col] ?? null, toned.columns[col]!, toned.highlight);
    expect([tone(0, growth), tone(1, growth), tone(2, growth)]).toEqual(["good", "bad", undefined]);
    expect(tone(2, closed)).toBe("neutral");
    expect(() =>
      buildTable({ data: rows, highlight: [{ column: "Growth", op: "~", value: 1, tone: "bad" }] }),
    ).toThrow(/highlight op "~"/);
  });

  it("formats for the reader's locale and exports raw values", () => {
    expect(formatCell(1200, block.columns[revenue]!, "en-US")).toBe("$1,200.00");
    expect(formatCell(-3.5, block.columns[growth]!, "en-US")).toBe("-3.5%");
    expect(formatCell("2024-03-05", block.columns[closed]!, "en-US")).toBe("Mar 5, 2024");
    expect(formatCell("https://www.acme.test/n", block.columns[4]!, "en-US")).toBe("acme.test/n");
    expect(tableToDelimited(block.columns, [["=SUM(A1)", -4, null, "a\tb", "x", true]], "\t")).toBe(
      "Region\tRevenue\tGrowth\tClosed\tSite\tWon\n'=SUM(A1)\t-4\t\ta b\tx\ttrue",
    );
  });
});

it("shortens a long cell for a row and tells a cut one from a whole one", () => {
  expect(clipCellText("short")).toBeNull();
  const clipped = clipCellText("word ".repeat(200));
  expect(clipped?.length).toBeLessThanOrEqual(301);
  expect(clipped?.endsWith("word…")).toBe(true);
  expect(clipCellText("a\n".repeat(20))?.split("\n")).toHaveLength(6);
  // A long link has no spaces to break at.
  expect(clipCellText(`see ${"x".repeat(900)}`)).toHaveLength(301);

  const whole = buildTable({ data: [["A"], ["y".repeat(2_000)]] });
  const cut = buildTable({ data: [["A"], ["y".repeat(2_001)]] });
  expect(hasCutCells(whole)).toBe(false);
  expect(hasCutCells(cut)).toBe(true);
});
