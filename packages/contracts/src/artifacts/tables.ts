import * as z from "zod";
import { Id } from "../ids.js";

/** Every limit on a table lives here. The backend enforces them; clients only show them. */
export const DATA_TABLE_LIMITS = {
  maxColumns: 50,
  maxRows: 10_000,
  maxRowBytes: 100 * 1024,
  maxNameLength: 120,
  maxColumnNameLength: 80,
  maxDescriptionLength: 2_000,
  maxSelectOptions: 50,
  maxOptionLength: 80,
  maxQueryRows: 500,
  maxBatchRows: 100,
  maxLinkedTablesPerBot: 10,
  maxCsvBytes: 10 * 1024 * 1024,
} as const;

export const DATA_TABLE_COLUMN_TYPES = [
  "text",
  "long_text",
  "number",
  "checkbox",
  "date",
  "select",
  "multi_select",
  "url",
  "email",
  "link",
] as const;
export const DataTableColumnTypeSchema = z.enum(DATA_TABLE_COLUMN_TYPES);
export type DataTableColumnType = z.infer<typeof DataTableColumnTypeSchema>;

const ColumnNameSchema = z.string().trim().min(1).max(DATA_TABLE_LIMITS.maxColumnNameLength);
const OptionsSchema = z
  .array(z.string().trim().min(1).max(DATA_TABLE_LIMITS.maxOptionLength))
  .max(DATA_TABLE_LIMITS.maxSelectOptions)
  .refine((options) => new Set(options).size === options.length, "Options must be unique");

/** What a column holds. Select values are stored as the option text; a link holds a row id. */
export const DataTableColumnSchema = z.object({
  id: z.string().min(1).max(40),
  name: ColumnNameSchema,
  type: DataTableColumnTypeSchema,
  options: OptionsSchema.optional(),
  /** The table a `link` column points into; null means this table. */
  linkTableId: Id.nullable().optional(),
});
export type DataTableColumn = z.infer<typeof DataTableColumnSchema>;

const NewDataTableColumnSchema = z.object({
  name: ColumnNameSchema,
  type: DataTableColumnTypeSchema,
  options: OptionsSchema.optional(),
  linkTableId: Id.nullable().optional(),
});
export type NewDataTableColumn = z.infer<typeof NewDataTableColumnSchema>;

const DATA_TABLE_BOT_PERMISSIONS = ["read", "write"] as const;
export const DataTableBotPermissionSchema = z.enum(DATA_TABLE_BOT_PERMISSIONS);
export type DataTableBotPermission = z.infer<typeof DataTableBotPermissionSchema>;

export const DataTableValues = z.record(z.string(), z.unknown());
export type DataTableValues = z.infer<typeof DataTableValues>;

export const DataTableSchema = z.object({
  id: Id,
  spaceId: Id,
  name: z.string(),
  description: z.string().nullable(),
  columns: z.array(DataTableColumnSchema),
  rowCount: z.number().int().nonnegative(),
  /** What the caller may do: bots see only tables they can read. */
  permission: z.enum(["read", "write"]),
  createdByBotId: Id.nullable(),
  createdByUserId: Id.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DataTable = z.infer<typeof DataTableSchema>;

export const DataTableRowSchema = z.object({
  id: Id,
  tableId: Id,
  values: DataTableValues,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DataTableRow = z.infer<typeof DataTableRowSchema>;

const DATA_TABLE_FILTER_OPS = [
  "eq",
  "neq",
  "contains",
  "gt",
  "gte",
  "lt",
  "lte",
  "empty",
  "not_empty",
] as const;
const DataTableFilterSchema = z.object({
  columnId: z.string().min(1).max(40),
  op: z.enum(DATA_TABLE_FILTER_OPS),
  value: z.unknown().optional(),
});
export type DataTableFilter = z.infer<typeof DataTableFilterSchema>;

const DataTableSortSchema = z.object({
  columnId: z.string().min(1).max(40),
  direction: z.enum(["asc", "desc"]).default("asc"),
});
export type DataTableSort = z.infer<typeof DataTableSortSchema>;

export const QueryTableRowsInput = z.object({
  tableId: Id,
  filters: z.array(DataTableFilterSchema).max(20).default([]),
  sort: z.array(DataTableSortSchema).max(5).default([]),
  /** Matches any text, select, url, email or number cell, ignoring case. */
  search: z.string().trim().max(200).optional(),
  limit: z.number().int().min(1).max(DATA_TABLE_LIMITS.maxQueryRows).default(100),
  offset: z.number().int().min(0).default(0),
});
export type QueryTableRowsInput = z.input<typeof QueryTableRowsInput>;

export const QueryTableRowsOutput = z.object({
  rows: z.array(DataTableRowSchema),
  total: z.number().int().nonnegative(),
});
export type QueryTableRowsOutput = z.infer<typeof QueryTableRowsOutput>;

const TableNameSchema = z.string().trim().min(1).max(DATA_TABLE_LIMITS.maxNameLength);
const DescriptionSchema = z.string().trim().max(DATA_TABLE_LIMITS.maxDescriptionLength);

export const CreateTableInput = z.object({
  name: TableNameSchema,
  description: DescriptionSchema.optional(),
  columns: z.array(NewDataTableColumnSchema).max(DATA_TABLE_LIMITS.maxColumns).default([]),
});
export type CreateTableInput = z.input<typeof CreateTableInput>;

export const ImportTableCsvInput = z.object({
  name: TableNameSchema,
  csv: z.string().min(1).max(DATA_TABLE_LIMITS.maxCsvBytes),
});
export type ImportTableCsvInput = z.infer<typeof ImportTableCsvInput>;

export const UpdateTableInput = z.object({
  tableId: Id,
  name: TableNameSchema.optional(),
  description: DescriptionSchema.nullable().optional(),
});
export type UpdateTableInput = z.infer<typeof UpdateTableInput>;

export const AddTableColumnInput = NewDataTableColumnSchema.extend({ tableId: Id });
export type AddTableColumnInput = z.infer<typeof AddTableColumnInput>;

/** Renames a column, changes its options, or converts it to another type. */
export const UpdateTableColumnInput = z.object({
  tableId: Id,
  columnId: z.string().min(1).max(40),
  name: ColumnNameSchema.optional(),
  type: DataTableColumnTypeSchema.optional(),
  options: OptionsSchema.optional(),
  linkTableId: Id.nullable().optional(),
});
export type UpdateTableColumnInput = z.infer<typeof UpdateTableColumnInput>;

export const RemoveTableColumnInput = z.object({
  tableId: Id,
  columnId: z.string().min(1).max(40),
});
export type RemoveTableColumnInput = z.infer<typeof RemoveTableColumnInput>;

export const InsertTableRowsInput = z.object({
  tableId: Id,
  rows: z.array(DataTableValues).min(1).max(DATA_TABLE_LIMITS.maxBatchRows),
});
export type InsertTableRowsInput = z.infer<typeof InsertTableRowsInput>;

export const UpdateTableRowInput = z.object({ tableId: Id, rowId: Id, values: DataTableValues });
export type UpdateTableRowInput = z.infer<typeof UpdateTableRowInput>;

export const DeleteTableRowsInput = z.object({
  tableId: Id,
  rowIds: z.array(Id).min(1).max(DATA_TABLE_LIMITS.maxBatchRows),
});
export type DeleteTableRowsInput = z.infer<typeof DeleteTableRowsInput>;

export const TableBotAccessSchema = z.object({
  /** Bots without an entry get this. */
  defaultAccess: DataTableBotPermissionSchema.nullable(),
  bots: z.array(
    z.object({ botId: Id, permission: DataTableBotPermissionSchema.or(z.literal("none")) }),
  ),
  /** Bots that record that kind of data in this table by default. */
  linkedBotIds: z.array(Id),
});
export type DataTableBotAccessList = z.infer<typeof TableBotAccessSchema>;

export const SetTableBotAccessInput = z.object({
  tableId: Id,
  defaultAccess: DataTableBotPermissionSchema.nullable().optional(),
  botId: Id.optional(),
  permission: DataTableBotPermissionSchema.or(z.literal("none")).optional(),
});
export type SetTableBotAccessInput = z.infer<typeof SetTableBotAccessInput>;

export const SetTableLinkInput = z.object({ tableId: Id, botId: Id, linked: z.boolean() });
export type SetTableLinkInput = z.infer<typeof SetTableLinkInput>;

/** A table one bot can edit, so it can be linked to it. */
export const BotTableSchema = z.object({ id: Id, name: z.string(), linked: z.boolean() });
export type BotTable = z.infer<typeof BotTableSchema>;
