import type { ConnectorTool } from "@lares/adapter-kit";
import { DATA_TABLE_COLUMN_TYPES, DATA_TABLE_LIMITS } from "@lares/contracts";

const tableId = { type: "string", description: "The table's id, from tables." };
const rowValues = {
  type: "object",
  description:
    "Cell values keyed by column name or id. Text is a string, number a number, checkbox true or false, date YYYY-MM-DD, select one option, multi_select a list of options, link a row id from the linked table. Send null to empty a cell.",
};
const columnSpec = {
  type: "object",
  properties: {
    name: { type: "string" },
    type: { type: "string", enum: [...DATA_TABLE_COLUMN_TYPES] },
    options: {
      type: "array",
      items: { type: "string" },
      description: "For select and multi_select.",
    },
    link_table_id: {
      type: "string",
      description: "For link: the table whose rows it points to (default this table).",
    },
  },
  required: ["name", "type"],
};

export const tableToolDefinitions: ConnectorTool[] = [
  {
    name: "tables",
    description:
      "List the tables you can use (a table is a small database the user and their bots share), or pass table_id to see one table's columns and row count. Records the user keeps adding to live here, not in files. Check here before creating a new table.",
    inputSchema: {
      type: "object",
      properties: { table_id: { type: "string", description: "Describe this table." } },
    },
    readOnly: true,
  },
  {
    name: "table_query",
    description: `Read rows from a table. Filter, sort, search and page. Returns at most ${DATA_TABLE_LIMITS.maxQueryRows} rows per call and the total that matched. Use it to answer questions such as which clients have not paid.`,
    inputSchema: {
      type: "object",
      properties: {
        table_id: tableId,
        filters: {
          type: "array",
          description: "All must match.",
          items: {
            type: "object",
            properties: {
              column: { type: "string", description: "Column name or id." },
              op: {
                type: "string",
                enum: ["eq", "neq", "contains", "gt", "gte", "lt", "lte", "empty", "not_empty"],
              },
              value: {},
            },
            required: ["column", "op"],
          },
        },
        sort: {
          type: "array",
          items: {
            type: "object",
            properties: {
              column: { type: "string" },
              direction: { type: "string", enum: ["asc", "desc"] },
            },
            required: ["column"],
          },
        },
        search: { type: "string", description: "Matches any cell, ignoring case." },
        limit: { type: "integer", minimum: 1, maximum: DATA_TABLE_LIMITS.maxQueryRows },
        offset: { type: "integer", minimum: 0 },
      },
      required: ["table_id"],
    },
    readOnly: true,
  },
  {
    name: "table_insert",
    description: `Add rows to a table, up to ${DATA_TABLE_LIMITS.maxBatchRows} per call. Check for an existing row with table_query first when the same thing may already be logged.`,
    inputSchema: {
      type: "object",
      properties: {
        table_id: tableId,
        rows: {
          type: "array",
          minItems: 1,
          maxItems: DATA_TABLE_LIMITS.maxBatchRows,
          items: rowValues,
        },
      },
      required: ["table_id", "rows"],
    },
  },
  {
    name: "table_update",
    description: "Change cells in one row. Only the cells you send change.",
    inputSchema: {
      type: "object",
      properties: {
        table_id: tableId,
        row_id: { type: "string", description: "The row's id, from table_query." },
        values: rowValues,
      },
      required: ["table_id", "row_id", "values"],
    },
  },
  {
    name: "table_delete_rows",
    description: "Delete rows from a table for good. The user is asked to approve first.",
    inputSchema: {
      type: "object",
      properties: {
        table_id: tableId,
        row_ids: {
          type: "array",
          minItems: 1,
          maxItems: DATA_TABLE_LIMITS.maxBatchRows,
          items: { type: "string" },
        },
      },
      required: ["table_id", "row_ids"],
    },
  },
  {
    name: "table_create",
    description: `Create a table for records that keep growing, such as job applications or expenses, when no existing table fits (check tables first). It starts shared with you only; the user can share it with other bots. At most ${DATA_TABLE_LIMITS.maxColumns} columns and ${DATA_TABLE_LIMITS.maxRows} rows.`,
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        description: { type: "string" },
        columns: { type: "array", items: columnSpec },
      },
      required: ["name", "columns"],
    },
  },
  {
    name: "table_link",
    description:
      "Link a table to yourself as your default place for that kind of record, in every chat and routine, or unlink it. Use when the user says where something should be recorded. You must be able to edit the table; this changes no one's access.",
    inputSchema: {
      type: "object",
      properties: {
        table_id: tableId,
        linked: { type: "boolean", description: "False to unlink. Default true." },
      },
      required: ["table_id"],
    },
  },
  {
    name: "table_add_column",
    description: "Add a column to a table. Existing rows stay empty in it.",
    inputSchema: {
      type: "object",
      properties: { table_id: tableId, ...columnSpec.properties },
      required: ["table_id", "name", "type"],
    },
  },
  {
    name: "table_change_column",
    description:
      "Rename a column, change its options, convert it to another type (cells that do not fit become empty), or remove it with its data. The user is asked to approve first.",
    inputSchema: {
      type: "object",
      properties: {
        table_id: tableId,
        column: { type: "string", description: "Column name or id." },
        new_name: { type: "string" },
        new_type: { type: "string", enum: [...DATA_TABLE_COLUMN_TYPES] },
        options: { type: "array", items: { type: "string" } },
        remove: { type: "boolean", description: "Delete the column and its data." },
      },
      required: ["table_id", "column"],
    },
  },
  {
    name: "table_share",
    description:
      "Share a table with another bot in this Space so it can read it, or read and write it. The user is asked to approve first.",
    inputSchema: {
      type: "object",
      properties: {
        table_id: tableId,
        bot_id: { type: "string", description: "The other bot's id." },
        permission: { type: "string", enum: ["read", "write"] },
      },
      required: ["table_id", "bot_id", "permission"],
    },
  },
];
