import type { DataTableColumn, DataTableRow } from "@lares/contracts";
import { DATA_TABLE_LIMITS } from "@lares/contracts";
import {
  Checkbox,
  Input,
  OptionSelect,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Textarea,
} from "@lares/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useSpaceQueries } from "../../lib/query/query";

type Commit = (value: unknown) => void;

/** One text-like cell: edits in place and saves when focus leaves or Enter is pressed. */
function TextCell({
  column,
  value,
  readOnly,
  commit,
}: {
  column: DataTableColumn;
  value: unknown;
  readOnly: boolean;
  commit: Commit;
}) {
  const shown = value === undefined || value === null ? "" : String(value);
  const [draft, setDraft] = useState(shown);
  const [seen, setSeen] = useState(shown);
  // A change from the server (a bot wrote the cell) replaces what is not being edited.
  if (seen !== shown) {
    setSeen(shown);
    setDraft(shown);
  }
  const cancelled = useRef(false);
  const save = () => {
    const kept = cancelled.current;
    cancelled.current = false;
    if (kept || draft === shown) return;
    // Text that is no number goes as typed: the server says so, where NaN would empty the cell.
    const number = column.type === "number" && draft.trim() !== "" ? Number(draft) : Number.NaN;
    commit(Number.isNaN(number) ? draft : number);
  };
  return (
    <Input
      aria-label={column.name}
      size="lg"
      className="min-w-40 rounded-none border-0 bg-transparent px-3 shadow-none focus-visible:ring-1"
      type={column.type === "date" ? "date" : "text"}
      inputMode={column.type === "number" ? "decimal" : undefined}
      value={column.type === "date" ? draft.slice(0, 10) : draft}
      readOnly={readOnly}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          setDraft(shown);
          // Leaving the field saves it, still with what was typed.
          cancelled.current = true;
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function LongTextCell({
  column,
  value,
  readOnly,
  commit,
}: {
  column: DataTableColumn;
  value: unknown;
  readOnly: boolean;
  commit: Commit;
}) {
  const shown = typeof value === "string" ? value : "";
  const [draft, setDraft] = useState(shown);
  return (
    <Popover
      onOpenChange={(open) => {
        if (open) setDraft(shown);
        else if (draft !== shown) commit(draft);
      }}
    >
      <PopoverTrigger
        aria-label={column.name}
        disabled={readOnly}
        className="block h-9 w-full min-w-40 truncate px-3 text-start"
      >
        {shown.split("\n")[0]}
      </PopoverTrigger>
      <PopoverContent className="w-96" align="start">
        <Textarea
          aria-label={column.name}
          rows={8}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      </PopoverContent>
    </Popover>
  );
}

function MultiSelectCell({
  column,
  value,
  readOnly,
  commit,
}: {
  column: DataTableColumn;
  value: unknown;
  readOnly: boolean;
  commit: Commit;
}) {
  const picked = Array.isArray(value) ? value.map(String) : [];
  return (
    <Popover>
      <PopoverTrigger
        aria-label={column.name}
        disabled={readOnly}
        className="block h-9 w-full min-w-40 truncate px-3 text-start"
      >
        {picked.join(", ")}
      </PopoverTrigger>
      <PopoverContent className="w-56 gap-2" align="start">
        {(column.options ?? []).map((option) => (
          <div key={option} className="flex items-center gap-2 text-body">
            <Checkbox
              aria-label={option}
              checked={picked.includes(option)}
              onCheckedChange={(checked) =>
                commit(checked ? [...picked, option] : picked.filter((item) => item !== option))
              }
            />
            {option}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}

/** The rows of the table a link column points into, labelled by their first column. */
function LinkCell({
  column,
  tableId,
  value,
  readOnly,
  commit,
}: {
  column: DataTableColumn;
  tableId: string;
  value: unknown;
  readOnly: boolean;
  commit: Commit;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const target = column.linkTableId ?? tableId;
  const targetTable = useQuery(queries.tables.get.queryOptions({ input: { tableId: target } }));
  // The default page is far smaller, and a linked row past it would show as empty.
  const rows = useQuery(
    queries.tables.rows.query.queryOptions({
      input: { tableId: target, limit: DATA_TABLE_LIMITS.maxQueryRows },
    }),
  );
  const labelColumn = targetTable.data?.columns[0]?.id;
  const label = (row: DataTableRow) =>
    String((labelColumn && row.values[labelColumn]) || t`Untitled`);
  return (
    <OptionSelect
      aria-label={column.name}
      size="lg"
      className="min-w-40 border-0 bg-transparent shadow-none"
      disabled={readOnly}
      value={typeof value === "string" ? value : ""}
      options={[
        { value: "", label: "" },
        ...(rows.data?.rows ?? []).map((row) => ({ value: row.id, label: label(row) })),
      ]}
      onValueChange={(next) => commit(next || null)}
    />
  );
}

export function TableCell({
  column,
  tableId,
  row,
  readOnly,
  onChange,
}: {
  column: DataTableColumn;
  tableId: string;
  row: DataTableRow;
  readOnly: boolean;
  onChange: (rowId: string, columnId: string, value: unknown) => void;
}) {
  const value = row.values[column.id];
  const commit: Commit = (next) => onChange(row.id, column.id, next);
  switch (column.type) {
    case "checkbox":
      return (
        <div className="flex h-9 items-center px-3">
          <Checkbox
            aria-label={column.name}
            checked={value === true}
            disabled={readOnly}
            onCheckedChange={(checked) => commit(checked)}
          />
        </div>
      );
    case "select":
      return (
        <OptionSelect
          aria-label={column.name}
          size="lg"
          className="min-w-40 border-0 bg-transparent shadow-none"
          disabled={readOnly}
          value={typeof value === "string" ? value : ""}
          options={[
            { value: "", label: "" },
            ...(column.options ?? []).map((o) => ({ value: o, label: o })),
          ]}
          onValueChange={(next) => commit(next || null)}
        />
      );
    case "multi_select":
      return <MultiSelectCell column={column} value={value} readOnly={readOnly} commit={commit} />;
    case "long_text":
      return <LongTextCell column={column} value={value} readOnly={readOnly} commit={commit} />;
    case "link":
      return (
        <LinkCell
          column={column}
          tableId={tableId}
          value={value}
          readOnly={readOnly}
          commit={commit}
        />
      );
    default:
      return <TextCell column={column} value={value} readOnly={readOnly} commit={commit} />;
  }
}
