import type {
  DataTableColumn,
  DataTableColumnType,
  DataTableValues,
  NewDataTableColumn,
} from "@lares/contracts";
import { DATA_TABLE_LIMITS } from "@lares/contracts";
import { isEmptyTableCell, validDateOnly } from "./table-cells.js";

/** RFC 4180 records: quoted fields, doubled quotes, CRLF or LF, an optional BOM. */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i] as string;
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === "") quoted = true;
    else if (char === ",") {
      record.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      record.push(field);
      field = "";
      records.push(record);
      record = [];
    } else field += char;
  }
  if (field !== "" || record.length > 0) {
    record.push(field);
    records.push(record);
  }
  return records.filter((row) => row.some((cell) => cell !== ""));
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function inferType(values: readonly string[]): DataTableColumnType {
  const filled = values.map((value) => value.trim()).filter(Boolean);
  if (filled.length === 0) return "text";
  // "02134" and long account numbers are text: as numbers they would lose digits.
  if (filled.every((value) => /^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/.test(value))) return "number";
  if (filled.every((value) => /^(true|false)$/i.test(value))) return "checkbox";
  if (filled.every((value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && validDateOnly(value)))
    return "date";
  if (filled.every((value) => EMAIL.test(value))) return "email";
  if (filled.every((value) => /^https?:\/\/\S+$/.test(value) && URL.canParse(value))) return "url";
  if (values.some((value) => value.length > 200 || value.includes("\n"))) return "long_text";
  return "text";
}

function cellFor(type: DataTableColumnType, raw: string): unknown {
  const value = raw.trim();
  if (!value) return null;
  if (type === "number") return Number(value);
  if (type === "checkbox") return value.toLowerCase() === "true";
  return type === "text" || type === "long_text" ? raw : value;
}

interface CsvTable {
  columns: NewDataTableColumn[];
  /** One entry per record, keyed by column position as a string. */
  rows: DataTableValues[];
}

/** The first record names the columns; types are inferred from what the rest holds. */
export function csvToTable(csv: string): CsvTable | { error: string } {
  const records = parseCsv(csv);
  const [header, ...body] = records;
  if (!header) return { error: "The file has no rows." };
  if (header.length > DATA_TABLE_LIMITS.maxColumns)
    return { error: `A table can have at most ${DATA_TABLE_LIMITS.maxColumns} columns.` };
  if (body.length > DATA_TABLE_LIMITS.maxRows)
    return { error: `A table can have at most ${DATA_TABLE_LIMITS.maxRows} rows.` };
  const used = new Set<string>();
  const columns = header.map((raw, index): NewDataTableColumn => {
    const base =
      raw.trim().slice(0, DATA_TABLE_LIMITS.maxColumnNameLength) || `Column ${index + 1}`;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    used.add(name.toLowerCase());
    return { name, type: inferType(body.map((row) => row[index] ?? "")) };
  });
  const rows = body.map((record) => {
    const values: DataTableValues = {};
    columns.forEach((column, index) => {
      const cell = cellFor(column.type, record[index] ?? "");
      if (cell !== null) values[String(index)] = cell;
    });
    return values;
  });
  return { columns, rows };
}

function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** A spreadsheet runs text that starts like a formula, so exported text starts with a quote mark. */
function defused(value: string): string {
  return /^[=+@\t\r]/.test(value) || (/^-/.test(value) && !/^-\d/.test(value))
    ? `'${value}`
    : value;
}

export function tableToCsv(
  columns: readonly DataTableColumn[],
  rows: ReadonlyArray<{ values: DataTableValues }>,
): string {
  const lines = [columns.map((column) => csvField(defused(column.name))).join(",")];
  for (const row of rows) {
    lines.push(
      columns
        .map((column) => {
          const value = row.values[column.id];
          if (isEmptyTableCell(value)) return "";
          if (column.type === "number" || column.type === "checkbox") return String(value);
          const text = Array.isArray(value) ? value.join(", ") : String(value);
          return csvField(defused(text));
        })
        .join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}
