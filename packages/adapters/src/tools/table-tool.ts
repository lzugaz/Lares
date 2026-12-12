import { SandboxFileTooLargeError } from "@lares/adapter-kit";
import type { TableBlock } from "@lares/contracts";
import { TableBlock as TableBlockSchema } from "@lares/contracts";
import {
  buildTable,
  containsSecret,
  readXlsxRows,
  redactSecrets,
  TableInputError,
  tableTextLines,
} from "@lares/core";

/**
 * show_table: the validated table block, ready to publish, or an error the model can fix in one
 * retry. `readFile` reads a file from the bot's home. Nothing is published when the table would
 * show a secret.
 */
export async function tableBlockFromTool(
  args: Record<string, unknown>,
  options: { secrets: string[]; readFile: (filePath: string) => Promise<Uint8Array> },
): Promise<{ block: TableBlock } | { error: string }> {
  try {
    const dataPath = typeof args.data_path === "string" ? args.data_path.trim() : "";
    if (args.data === undefined && !dataPath) {
      throw new TableInputError("Pass data (rows) or data_path (a file in your home).");
    }
    let data = args.data;
    if (data === undefined) {
      if (!/\.(?:csv|tsv|json|xlsx|md|txt)$/i.test(dataPath)) {
        throw new TableInputError(
          "data_path must be a .csv, .tsv, .json, .xlsx, .md or .txt file.",
        );
      }
      const bytes = await options.readFile(dataPath).catch((error: unknown) => {
        if (error instanceof SandboxFileTooLargeError) {
          throw new TableInputError(`${dataPath} is too large to load; keep the rows you need.`);
        }
        throw error;
      });
      data = /\.xlsx$/i.test(dataPath) ? readXlsxRows(bytes) : new TextDecoder().decode(bytes);
    }
    const block = TableBlockSchema.parse(buildTable({ ...args, data }));
    if (
      containsSecret(
        [block, tableTextLines(block, { maxRows: block.rows.length })],
        options.secrets,
      )
    ) {
      return { error: "This table contains a secret. Don't show it." };
    }
    return { block };
  } catch (error) {
    if (error instanceof TableInputError) return { error: error.message };
    return {
      error: redactSecrets(error instanceof Error ? error.message : String(error), options.secrets),
    };
  }
}
