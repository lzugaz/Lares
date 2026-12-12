import { tableToXlsx } from "@lares/core";
import { describe, expect, it } from "vitest";
import { tableBlockFromTool } from "./table-tool.js";

const files = (name: string, content: string | Uint8Array) => ({
  secrets: ["sk-live-secret"],
  readFile: async (path: string) => {
    expect(path).toBe(name);
    return typeof content === "string" ? new TextEncoder().encode(content) : content;
  },
});

describe("show_table", () => {
  it("reads a CSV file from the bot's home", async () => {
    const result = await tableBlockFromTool(
      { data_path: "sales.csv" },
      files("sales.csv", "a,b\n1,2\n"),
    );
    expect(result).toMatchObject({ block: { kind: "table", rows: [[1, 2]] } });
  });

  it("reads the first sheet of an .xlsx file", async () => {
    const xlsx = tableToXlsx({
      columns: [{ name: "n", label: "N", format: "number" }],
      rows: [[5], [7]],
    });
    const result = await tableBlockFromTool({ data_path: "book.xlsx" }, files("book.xlsx", xlsx));
    expect(result).toMatchObject({ block: { rows: [[5], [7]] } });
  });

  it("tells the model how to fix its call", async () => {
    const options = files("x", "");
    expect(await tableBlockFromTool({}, options)).toEqual({
      error: "Pass data (rows) or data_path (a file in your home).",
    });
    expect(await tableBlockFromTool({ data: [{ a: 1 }], columns: ["b"] }, options)).toEqual({
      error: 'Unknown column "b" in columns. Available columns: "a".',
    });
    expect(await tableBlockFromTool({ data_path: "notes.docx" }, options)).toMatchObject({
      error: expect.stringContaining(".csv, .tsv, .json, .xlsx"),
    });
  });

  it("refuses a table that shows a secret", async () => {
    const result = await tableBlockFromTool({ data: [{ key: "sk-live-secret" }] }, files("x", ""));
    expect(result).toEqual({ error: "This table contains a secret. Don't show it." });
  });
});
