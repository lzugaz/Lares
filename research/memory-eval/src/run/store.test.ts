import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { JsonlTable } from "./store.js";

type Row = { condition: string; itemId: string; error?: string; n?: number };

describe("JsonlTable crash safety", () => {
  it("ignores a torn last line and keeps appending on a fresh line", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "store-"));
    const table = new JsonlTable<Row>(dir, "rows");
    table.append({ condition: "a", itemId: "1" });
    table.append({ condition: "a", itemId: "2" });
    appendFileSync(table.file, '{"condition":"a","itemId":"3","n'); // crash mid-write
    expect([...table.done()].sort()).toEqual(["a|1", "a|2"]);
    table.append({ condition: "a", itemId: "3" });
    table.append({ condition: "a", itemId: "4" });
    expect([...table.done()].sort()).toEqual(["a|1", "a|2", "a|3", "a|4"]);
    const lines = readFileSync(table.file, "utf8").split("\n").filter(Boolean);
    expect(lines.length).toBe(5); // 4 rows + the ignored torn fragment, no duplicates
  });

  it("retries failed rows and tolerates an empty file", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "store-"));
    const table = new JsonlTable<Row>(dir, "rows");
    writeFileSync(table.file, "");
    table.append({ condition: "a", itemId: "1", error: "x" });
    expect(table.done().size).toBe(0);
    table.append({ condition: "a", itemId: "1" });
    expect(table.done().size).toBe(1);
  });
});
