import type { TableBlock, TableCell } from "@lares/contracts";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { parseDate } from "./table-values.js";

const xml = (text: string) =>
  text.replace(/[^\P{Cc}\t\n\r]/gu, "").replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const columnLetters = (index: number) => {
  let letters = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26))
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return letters;
};

/** Days since 1899-12-30, which is how a workbook stores a date. */
function excelSerial(iso: string): number | null {
  const time = Date.parse(
    iso.length === 10 ? `${iso}T00:00:00Z` : /(?:Z|[+-]\d\d:?\d\d)$/.test(iso) ? iso : `${iso}Z`,
  );
  return Number.isNaN(time) ? null : time / 86_400_000 + 25_569;
}

// Style ids in the styles part below: 0 plain, 1 header, 2 date, 3 date and time, 4 percent, 5 amount.
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd\\ hh:mm"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`;

/** A one-sheet .xlsx of the table: the header in bold, dates, percents and amounts as real cells. */
export function tableToXlsx(block: Pick<TableBlock, "title" | "columns" | "rows">): Uint8Array {
  const cell = (value: TableCell, at: string, format: string): string => {
    if (value === null) return "";
    if (typeof value === "boolean") return `<c r="${at}" t="b"><v>${value ? 1 : 0}</v></c>`;
    if (typeof value === "number") {
      if (format === "percent") return `<c r="${at}" s="4"><v>${value / 100}</v></c>`;
      return `<c r="${at}"${format === "currency" ? ' s="5"' : ""}><v>${value}</v></c>`;
    }
    const serial = format === "date" ? excelSerial(parseDate(value) ?? "") : null;
    if (serial !== null)
      return `<c r="${at}" s="${value.length > 10 ? 3 : 2}"><v>${serial}</v></c>`;
    return `<c r="${at}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  };
  const header = block.columns
    .map(
      (column, i) =>
        `<c r="${columnLetters(i)}1" s="1" t="inlineStr"><is><t>${xml(column.label)}</t></is></c>`,
    )
    .join("");
  const body = block.rows.map(
    (row, r) =>
      `<row r="${r + 2}">${row.map((value, i) => cell(value, `${columnLetters(i)}${r + 2}`, block.columns[i]?.format ?? "text")).join("")}</row>`,
  );
  const widths = block.columns
    .map((column, i) => {
      const longest = Math.max(
        column.label.length,
        ...block.rows.slice(0, 200).map((row) => String(row[i] ?? "").length),
      );
      return `<col min="${i + 1}" max="${i + 1}" width="${Math.min(60, Math.max(8, longest + 2))}" customWidth="1"/>`;
    })
    .join("");
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths}</cols><sheetData><row r="1">${header}</row>${body.join("")}</sheetData></worksheet>`;
  const name = xml((block.title ?? "Table").replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Table");
  return zipSync({
    "[Content_Types].xml": strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    ),
    "_rels/.rels": strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    ),
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    ),
    "xl/styles.xml": strToU8(STYLES),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
  });
}

const unxml = (text: string) =>
  text
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

const textOf = (fragment: string) =>
  unxml([...fragment.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(""));

const MAX_PART_BYTES = 50 * 1024 * 1024;

/** True for the number formats a workbook uses for dates and times. */
const isDateFormat = (id: number, code?: string) =>
  (id >= 14 && id <= 22) ||
  (id >= 27 && id <= 36) ||
  (id >= 45 && id <= 47) ||
  (id >= 50 && id <= 58) ||
  (code !== undefined && /[dmyh]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "")));

function fromSerial(serial: number): string {
  const iso = new Date(Math.round((serial - 25_569) * 86_400_000)).toISOString();
  return serial % 1 === 0 ? iso.slice(0, 10) : iso.slice(0, 19);
}

/** More rows than this take too much memory to hold at once. */
const MAX_SHEET_ROWS = 100_000;

/**
 * The first sheet of an .xlsx as rows of cells, header first. Dates come back as ISO text. Every
 * row with a value is read, so the table built from it can say how many it leaves out. Sheets often
 * carry many formatted but empty rows, which are skipped.
 */
export function readXlsxRows(bytes: Uint8Array): unknown[][] {
  const files = unzipSync(bytes, {
    filter: (file) =>
      file.originalSize <= MAX_PART_BYTES &&
      /^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(
        file.name,
      ),
  });
  const part = (name: string) => (files[name] ? strFromU8(files[name]) : "");
  const rid = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(part("xl/workbook.xml"))?.[1];
  const target = rid
    ? new RegExp(`<Relationship\\b[^>]*\\bId="${rid}"[^>]*>`)
        .exec(part("xl/_rels/workbook.xml.rels"))?.[0]
        .match(/Target="([^"]+)"/)?.[1]
    : undefined;
  const sheetPath = target
    ? `xl/${target.replace(/^\/?(?:xl\/)?/, "")}`
    : "xl/worksheets/sheet1.xml";
  const sheet = part(sheetPath);
  if (!sheet) throw new Error("The workbook has no readable sheet.");
  const strings = [...part("xl/sharedStrings.xml").matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(
    (m) => textOf(m[1] ?? ""),
  );
  const styles = part("xl/styles.xml");
  const custom = new Map(
    [...styles.matchAll(/<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)].map((m) => [
      Number(m[1]),
      unxml(m[2] ?? ""),
    ]),
  );
  const cellXfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? "";
  const dateStyles = new Set(
    [...cellXfs.matchAll(/<xf\b([^>]*)>/g)].flatMap((m, index) => {
      const id = Number(/numFmtId="(\d+)"/.exec(m[1] ?? "")?.[1] ?? 0);
      return isDateFormat(id, custom.get(id)) ? [index] : [];
    }),
  );
  const rows: unknown[][] = [];
  for (const rowMatch of sheet.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row: unknown[] = [];
    for (const c of (rowMatch[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1] ?? "";
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1] ?? "";
      const index = [...ref].reduce((acc, ch) => acc * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      if (index < 0 || index >= 200) continue;
      const type = /\bt="(\w+)"/.exec(attrs)?.[1];
      const style = Number(/\bs="(\d+)"/.exec(attrs)?.[1] ?? 0);
      const inner = c[2] ?? "";
      const raw = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? "";
      let value: unknown = null;
      if (type === "s") value = strings[Number(raw)] ?? null;
      else if (type === "inlineStr") value = textOf(inner);
      else if (type === "str") value = unxml(raw);
      else if (type === "b") value = raw === "1";
      else if (type !== "e" && raw !== "") {
        const number = Number(raw);
        value = dateStyles.has(style) && Number.isFinite(number) ? fromSerial(number) : number;
      }
      while (row.length < index) row.push(null);
      row[index] = value;
    }
    if (!row.some((value) => value !== null && value !== "")) continue;
    if (rows.length >= MAX_SHEET_ROWS) {
      throw new Error(
        `The first sheet has more than ${MAX_SHEET_ROWS.toLocaleString("en-US")} rows. Save the rows to show in a smaller file.`,
      );
    }
    rows.push(row);
  }
  if (rows.length === 0) throw new Error("The workbook's first sheet is empty.");
  const width = rows.reduce((most, row) => Math.max(most, row.length), 0);
  return rows.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? null));
}
