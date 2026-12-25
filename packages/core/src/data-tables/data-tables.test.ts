import type { DataTableColumn } from "@lares/contracts";
import { describe, expect, it } from "vitest";
import { botTablePermission } from "./table-bot-access.js";
import { convertCell, deriveOptions, validateCell, validateRowValues } from "./table-cells.js";
import { csvToTable, parseCsv, tableToCsv } from "./table-csv.js";
import { queryTableRows } from "./table-query.js";

const col = (
  type: DataTableColumn["type"],
  extra: Partial<DataTableColumn> = {},
): DataTableColumn => ({
  id: `c_${type}`,
  name: type,
  type,
  ...extra,
});

describe("cell validation", () => {
  it("accepts and normalizes each type, and empties become null", () => {
    expect(validateCell(col("number"), "12.5")).toEqual({ ok: true, value: 12.5 });
    expect(validateCell(col("checkbox"), true)).toEqual({ ok: true, value: true });
    expect(validateCell(col("date"), "2026-03-31")).toEqual({ ok: true, value: "2026-03-31" });
    expect(validateCell(col("date"), "2026-03-31T10:00:00+02:00")).toEqual({
      ok: true,
      value: "2026-03-31T08:00:00.000Z",
    });
    expect(validateCell(col("select", { options: ["Open", "Closed"] }), "open")).toEqual({
      ok: true,
      value: "Open",
    });
    expect(validateCell(col("multi_select", { options: ["a", "b"] }), ["a", "A", "b"])).toEqual({
      ok: true,
      value: ["a", "b"],
    });
    expect(validateCell(col("text"), "")).toEqual({ ok: true, value: null });
    expect(validateCell(col("multi_select", { options: ["a"] }), [])).toEqual({
      ok: true,
      value: null,
    });
  });

  it("refuses values that do not fit", () => {
    for (const [type, value] of [
      ["number", "abc"],
      ["number", Number.POSITIVE_INFINITY],
      ["checkbox", "yes"],
      ["date", "2026-02-31"],
      ["date", "tomorrow"],
      ["url", "javascript:alert(1)"],
      ["email", "nobody"],
      ["select", "Missing"],
    ] as const) {
      expect(validateCell(col(type, { options: ["Open"] }), value).ok).toBe(false);
    }
  });

  it("limits the length of single-line text and the size of a row", () => {
    expect(validateCell(col("text"), "x".repeat(2001)).ok).toBe(false);
    expect(validateCell(col("long_text"), "x".repeat(2001)).ok).toBe(true);
    const long = col("long_text");
    expect(validateRowValues([long], { [long.id]: "x".repeat(100 * 1024) }).ok).toBe(false);
  });

  it("takes column names as well as ids and rejects unknown columns", () => {
    const name = col("text", { id: "c1", name: "Company" });
    expect(validateRowValues([name], { company: "Acme" })).toEqual({
      ok: true,
      values: { c1: "Acme" },
    });
    expect(validateRowValues([name], { nope: "x" }).ok).toBe(false);
  });
});

describe("type conversion", () => {
  const text = col("text");
  it("keeps what fits and empties what does not", () => {
    expect(convertCell(text, col("number"), "1,200")).toBe(1200);
    expect(convertCell(text, col("number"), "lots")).toBeNull();
    expect(convertCell(col("number"), text, 4)).toBe("4");
    expect(convertCell(col("checkbox"), col("number"), true)).toBe(1);
    expect(convertCell(text, col("checkbox"), "Yes")).toBe(true);
    expect(convertCell(text, col("date"), "March 5, 2026")).toBe("2026-03-05");
    expect(convertCell(text, col("select", { options: ["Red"] }), "red")).toBe("Red");
    expect(convertCell(col("multi_select"), text, ["a", "b"])).toBe("a, b");
    expect(convertCell(text, col("multi_select", { options: ["a", "b"] }), "a, b, c")).toBeNull();
    expect(convertCell(text, col("email"), "a@b.co")).toBe("a@b.co");
  });
  it("derives options from existing text", () => {
    expect(deriveOptions(["Red", "red", "Blue", "Red", "", null])).toEqual(["Red", "red", "Blue"]);
  });
});

describe("querying rows", () => {
  const status = col("select", { id: "s", name: "Status", options: ["Paid", "Unpaid"] });
  const amount = col("number", { id: "a", name: "Amount" });
  const client = col("text", { id: "c", name: "Client" });
  const columns = [client, status, amount];
  const rows = [
    { values: { c: "Acme", s: "Paid", a: 100 } },
    { values: { c: "Birch", s: "Unpaid", a: 40 } },
    { values: { c: "Cedar", a: 250 } },
    { values: { c: "acre", s: "Unpaid" } },
  ];
  it("filters, sorts with empties last, and searches", () => {
    expect(
      queryTableRows(columns, rows, { filters: [{ columnId: "s", op: "eq", value: "unpaid" }] }),
    ).toHaveLength(2);
    expect(
      queryTableRows(columns, rows, { filters: [{ columnId: "s", op: "empty" }] }),
    ).toHaveLength(1);
    expect(
      queryTableRows(columns, rows, { filters: [{ columnId: "a", op: "gte", value: 100 }] }),
    ).toHaveLength(2);
    expect(
      queryTableRows(columns, rows, { sort: [{ columnId: "a", direction: "desc" }] }).map(
        (r) => r.values.c,
      ),
    ).toEqual(["Cedar", "Acme", "Birch", "acre"]);
    expect(queryTableRows(columns, rows, { search: "AC" }).map((r) => r.values.c)).toEqual([
      "Acme",
      "acre",
    ]);
  });
  it("refuses a column that does not exist", () => {
    expect(() =>
      queryTableRows(columns, rows, { sort: [{ columnId: "zzz", direction: "asc" }] }),
    ).toThrow();
  });
});

describe("csv", () => {
  it("parses quotes, embedded newlines and CRLF", () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, y","line\n2"\r\n"he said ""hi""",\r\n')).toEqual([
      ["a", "b"],
      ["x, y", "line\n2"],
      ['he said "hi"', ""],
    ]);
  });
  it("infers column types and keeps names unique", () => {
    const table = csvToTable(
      "Name,Name,Seats,Paid,Due,Mail\nAcme,x,5,true,2026-01-02,a@b.co\nBirch,y,,false,2026-02-03,c@d.co\n",
    );
    if ("error" in table) throw new Error(table.error);
    expect(table.columns.map((c) => [c.name, c.type])).toEqual([
      ["Name", "text"],
      ["Name 2", "text"],
      ["Seats", "number"],
      ["Paid", "checkbox"],
      ["Due", "date"],
      ["Mail", "email"],
    ]);
    expect(table.rows[1]).toEqual({
      "0": "Birch",
      "1": "y",
      "3": false,
      "4": "2026-02-03",
      "5": "c@d.co",
    });
  });
  it("keeps codes and impossible dates as text instead of losing them", () => {
    const table = csvToTable("Zip,Account,Due,Cost\n02134,12345678901234567890,2026-02-31,0.5\n");
    if ("error" in table) throw new Error(table.error);
    expect(table.columns.map((c) => c.type)).toEqual(["text", "text", "text", "number"]);
    expect(table.rows[0]).toEqual({
      "0": "02134",
      "1": "12345678901234567890",
      "2": "2026-02-31",
      "3": 0.5,
    });
  });
  it("refuses too many columns and empty files", () => {
    expect("error" in csvToTable("")).toBe(true);
    expect(
      "error" in csvToTable(`${Array.from({ length: 51 }, (_, i) => `c${i}`).join(",")}\n`),
    ).toBe(true);
  });
  it("exports without letting a spreadsheet run a cell as a formula", () => {
    const text = col("text", { id: "t", name: "Note" });
    const number = col("number", { id: "n", name: "Cost" });
    const csv = tableToCsv(
      [text, number],
      [{ values: { t: '=HYPERLINK("x")', n: -3 } }, { values: { t: "plain, with comma" } }],
    );
    expect(csv).toBe(`Note,Cost\r\n"'=HYPERLINK(""x"")",-3\r\n"plain, with comma",\r\n`);
  });
});

it("filters untouched checkboxes as unchecked and a day whatever its time", () => {
  const columns = [col("checkbox"), col("date")];
  const rows = [
    { values: { c_checkbox: true, c_date: "2026-03-31T10:00:00.000Z" } },
    { values: { c_date: "2026-04-01" } },
  ];
  const found = (columnId: string, op: "eq" | "neq" | "gt" | "lte", value: unknown) =>
    queryTableRows(columns, rows, { filters: [{ columnId, op, value }] }).map((row) =>
      rows.indexOf(row),
    );
  expect(found("c_checkbox", "eq", false)).toEqual([1]);
  expect(found("c_checkbox", "neq", true)).toEqual([1]);
  expect(found("c_date", "eq", "2026-03-31")).toEqual([0]);
  expect(found("c_date", "lte", "2026-03-31")).toEqual([0]);
  expect(found("c_date", "gt", "2026-03-31")).toEqual([1]);
});

describe("bot access", () => {
  it("lets a bot's own entry beat the default, even to remove access", () => {
    expect(botTablePermission("write", [], "b1")).toBe("write");
    expect(botTablePermission("write", [{ botId: "b1", permission: "none" }], "b1")).toBeNull();
    expect(botTablePermission(null, [{ botId: "b1", permission: "read" }], "b1")).toBe("read");
    expect(botTablePermission(null, [{ botId: "b1", permission: "read" }], "b2")).toBeNull();
  });
});
