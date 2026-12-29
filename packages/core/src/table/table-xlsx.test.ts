import { MAX_TABLE_ROWS } from "@lares/contracts";
import { describe, expect, it } from "vitest";
import { buildTable } from "./table-build.js";
import { tableColumnSizes } from "./table-view.js";
import { readXlsxRows, tableToXlsx } from "./table-xlsx.js";

describe("xlsx", () => {
  it("round-trips a table, with dates and percents as real cells", () => {
    const block = buildTable({
      data: [
        { Name: "A & B", Closed: "2024-03-05", Growth: "12%", Qty: 3 },
        { Name: "C", Closed: "2024-03-06", Growth: "-4%", Qty: null },
      ],
    });
    const rows = readXlsxRows(tableToXlsx(block));
    expect(rows[0]).toEqual(["Name", "Closed", "Growth", "Qty"]);
    expect(rows[1]).toEqual(["A & B", "2024-03-05", 0.12, 3]);
    expect(rows[2]).toEqual(["C", "2024-03-06", -0.04, null]);
  });

  it("reads past the row limit, so the card can say how many rows it leaves out", () => {
    const columns = [{ name: "N", label: "N", format: "number" as const }];
    const rows = Array.from({ length: MAX_TABLE_ROWS + 3 }, (_, i) => [i]);
    const block = buildTable({ data: readXlsxRows(tableToXlsx({ columns, rows })) });
    expect(block.rows).toHaveLength(MAX_TABLE_ROWS);
    expect(block.truncated).toBe(3);
  });

  it("skips empty rows and refuses a sheet too large to hold", () => {
    const columns = [{ name: "N", label: "N", format: "number" as const }];
    const gaps = tableToXlsx({ columns, rows: [[1], [null], [2], [null]] });
    expect(readXlsxRows(gaps)).toEqual([["N"], [1], [2]]);
    const rows = Array.from({ length: 100_001 }, (_, i) => [i]);
    expect(() => readXlsxRows(tableToXlsx({ columns, rows }))).toThrow(/more than 100,000 rows/);
  });
});

it("sizes a column of long badges like text, so it cannot grow without end", () => {
  const columns = [{ name: "S", label: "S", format: "badge" as const }];
  expect(tableColumnSizes({ columns, rows: [["x".repeat(500)]] })).toEqual(["long"]);
  expect(tableColumnSizes({ columns, rows: [["Waiting"]] })).toEqual([96]);
});
