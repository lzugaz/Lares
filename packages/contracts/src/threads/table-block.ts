import * as z from "zod";

export const MAX_TABLE_ROWS = 5_000;
export const MAX_TABLE_COLUMNS = 50;
export const MAX_TABLE_CELL_LENGTH = 2_000;
/** Stored size cap, in characters of JSON, so one table cannot bloat a thread. */
export const MAX_TABLE_JSON_LENGTH = 1_000_000;

export const TABLE_FORMATS = [
  "text",
  "number",
  "currency",
  "percent",
  "date",
  "link",
  "badge",
  "boolean",
] as const;
export const TableFormat = z.enum(TABLE_FORMATS);
export type TableFormat = z.infer<typeof TableFormat>;

export const TABLE_TONES = ["good", "bad", "neutral"] as const;
export const TABLE_HIGHLIGHT_OPS = [">", ">=", "<", "<=", "=", "!=", "contains"] as const;

/** Numbers stay numbers, dates are ISO text, links are URLs or `[label](url)`. */
export const TableCell = z.union([
  z.string().max(MAX_TABLE_CELL_LENGTH),
  z.number(),
  z.boolean(),
  z.null(),
]);
export type TableCell = z.infer<typeof TableCell>;

export const TableColumn = z.strictObject({
  name: z.string().max(200),
  label: z.string().max(200),
  format: TableFormat,
  currency: z.string().length(3).optional(),
  decimals: z.number().int().min(0).max(10).optional(),
  align: z.enum(["start", "center", "end"]).optional(),
});
export type TableColumn = z.infer<typeof TableColumn>;

export const TableHighlight = z.strictObject({
  column: z.string().max(200),
  op: z.enum(TABLE_HIGHLIGHT_OPS),
  value: z.union([z.string().max(200), z.number()]),
  tone: z.enum(TABLE_TONES),
});
export type TableHighlight = z.infer<typeof TableHighlight>;

export const TableTotal = z.strictObject({
  column: z.string().max(200),
  op: z.enum(["sum", "avg"]),
});
export type TableTotal = z.infer<typeof TableTotal>;

export const TableBlock = z
  .strictObject({
    kind: z.literal("table"),
    title: z.string().max(200).optional(),
    columns: z.array(TableColumn).min(1).max(MAX_TABLE_COLUMNS),
    rows: z.array(z.array(TableCell)).max(MAX_TABLE_ROWS),
    /** The order the rows arrive in, which the card shows until a reader sorts. */
    sort: z.strictObject({ column: z.string().max(200), desc: z.boolean() }).optional(),
    groupBy: z.string().max(200).optional(),
    totals: z.array(TableTotal).max(MAX_TABLE_COLUMNS).optional(),
    highlight: z.array(TableHighlight).max(20).optional(),
    /** Rows left out because the table was over the size limit. */
    truncated: z.number().int().positive().optional(),
  })
  .refine((block) => block.rows.every((row) => row.length === block.columns.length), {
    message: "Every row needs one cell per column",
  });
export type TableBlock = z.infer<typeof TableBlock>;
