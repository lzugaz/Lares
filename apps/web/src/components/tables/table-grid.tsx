import type { DataTable, DataTableRow, DataTableSort } from "@lares/contracts";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  SidewaysScroll,
} from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowDown, ArrowUp, ChevronDown, Plus, Trash2 } from "lucide-react";
import { TableCell } from "./table-cell";

export function TableGrid({
  table,
  rows,
  sort,
  onSort,
  onEditColumn,
  onRemoveColumn,
  onAddColumn,
  onAddRow,
  onChange,
  onRemoveRow,
}: {
  table: DataTable;
  rows: readonly DataTableRow[];
  sort: DataTableSort | null;
  onSort: (sort: DataTableSort | null) => void;
  onEditColumn: (columnId: string) => void;
  onRemoveColumn: (columnId: string) => void;
  onAddColumn: () => void;
  onAddRow: () => void;
  onChange: (rowId: string, columnId: string, value: unknown) => void;
  onRemoveRow: (rowId: string) => void;
}) {
  const { t } = useLingui();
  const readOnly = table.permission !== "write";
  return (
    <SidewaysScroll frameClassName="min-h-0 overflow-hidden rounded-xl border border-border bg-card">
      <table className="w-full border-collapse text-body">
        <thead className="sticky top-0 z-10 bg-card">
          <tr className="border-b border-border text-label text-muted-foreground">
            {table.columns.map((column) => (
              <th
                key={column.id}
                className="border-e border-border p-0 text-start align-top font-medium"
              >
                <DropdownMenu>
                  <DropdownMenuTrigger className="flex min-h-9 w-full items-center justify-between gap-2 px-3 text-start font-medium">
                    <span className="w-max max-w-[min(36ch,70vw)] break-words">{column.name}</span>
                    {sort?.columnId === column.id ? (
                      sort.direction === "asc" ? (
                        <ArrowUp size={14} aria-hidden="true" />
                      ) : (
                        <ArrowDown size={14} aria-hidden="true" />
                      )
                    ) : (
                      <ChevronDown size={14} aria-hidden="true" className="opacity-50" />
                    )}
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="min-w-44">
                    <DropdownMenuItem
                      onClick={() =>
                        onSort(
                          sort?.columnId === column.id && sort.direction === "asc"
                            ? null
                            : { columnId: column.id, direction: "asc" },
                        )
                      }
                    >
                      <Trans>Sort ascending</Trans>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() =>
                        onSort(
                          sort?.columnId === column.id && sort.direction === "desc"
                            ? null
                            : { columnId: column.id, direction: "desc" },
                        )
                      }
                    >
                      <Trans>Sort descending</Trans>
                    </DropdownMenuItem>
                    {readOnly ? null : (
                      <>
                        <DropdownMenuItem onClick={() => onEditColumn(column.id)}>
                          <Trans>Edit column</Trans>
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => onRemoveColumn(column.id)}>
                          <Trans>Delete column</Trans>
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </th>
            ))}
            <th className="w-10 p-0">
              {readOnly ? null : (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t`Add column`}
                  onClick={onAddColumn}
                >
                  <Plus aria-hidden="true" />
                </Button>
              )}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <tr key={row.id} className="group">
              {table.columns.map((column) => (
                <td key={column.id} className="border-e border-border p-0 align-top">
                  <TableCell
                    column={column}
                    tableId={table.id}
                    row={row}
                    readOnly={readOnly}
                    onChange={onChange}
                  />
                </td>
              ))}
              <td className="w-10 p-0 pt-1 text-center align-top">
                {readOnly ? null : (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t`Delete row`}
                    className="text-muted-foreground opacity-0 hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
                    onClick={() => onRemoveRow(row.id)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {readOnly ? null : (
        <button
          type="button"
          onClick={onAddRow}
          className="sticky start-0 flex h-9 w-full items-center gap-2 border-t border-border px-3 text-muted-foreground hover:bg-accent/50"
        >
          <Plus size={14} aria-hidden="true" />
          <Trans>New row</Trans>
        </button>
      )}
    </SidewaysScroll>
  );
}
