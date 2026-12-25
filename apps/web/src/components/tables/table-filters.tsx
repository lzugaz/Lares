import type { DataTable, DataTableColumn, DataTableFilter } from "@lares/contracts";
import {
  Button,
  Input,
  OptionSelect,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { ListFilter, Plus, X } from "lucide-react";

type Op = DataTableFilter["op"];
/** A filter as typed: the value is text until the query is built. */
export type FilterDraft = { columnId: string; op: Op; value: string };

/** The condition a column's filter really has: one its type lacks falls back to its first. */
function shownOp(column: DataTableColumn, op: Op): Op {
  if (op !== "contains") return op;
  return ["number", "date", "checkbox", "select"].includes(column.type) ? "eq" : op;
}

function useOps(column: DataTableColumn | undefined): { value: Op; label: string }[] {
  const { t } = useLingui();
  const empty = [
    { value: "empty" as const, label: t`is empty` },
    { value: "not_empty" as const, label: t`is not empty` },
  ];
  const is = [
    { value: "eq" as const, label: t`is` },
    { value: "neq" as const, label: t`is not` },
  ];
  switch (column?.type) {
    case "number":
    case "date":
      return [...is, { value: "gt", label: ">" }, { value: "lt", label: "<" }, ...empty];
    case "checkbox":
      return is;
    case "select":
      return [...is, ...empty];
    case "multi_select":
      return [{ value: "contains", label: t`contains` }, ...empty];
    default:
      return [{ value: "contains", label: t`contains` }, ...is, ...empty];
  }
}

/** The query's filters: values typed for their column, rows with no usable value dropped. */
export function toFilters(table: DataTable, drafts: readonly FilterDraft[]): DataTableFilter[] {
  return drafts.flatMap((draft): DataTableFilter[] => {
    const column = table.columns.find((item) => item.id === draft.columnId);
    if (!column) return [];
    const op = shownOp(column, draft.op);
    if (op === "empty" || op === "not_empty") return [{ columnId: draft.columnId, op }];
    if (draft.value.trim() === "") return [];
    if (column.type === "number" && !Number.isFinite(Number(draft.value))) return [];
    const value =
      column.type === "number"
        ? Number(draft.value)
        : column.type === "checkbox"
          ? draft.value === "true"
          : draft.value;
    return [{ columnId: draft.columnId, op, value }];
  });
}

function FilterRow({
  table,
  draft,
  onChange,
  onRemove,
}: {
  table: DataTable;
  draft: FilterDraft;
  onChange: (draft: FilterDraft) => void;
  onRemove: () => void;
}) {
  const { t } = useLingui();
  const column = table.columns.find((item) => item.id === draft.columnId);
  const ops = useOps(column);
  const needsValue = draft.op !== "empty" && draft.op !== "not_empty";
  return (
    <li className="flex items-center gap-2">
      <OptionSelect
        aria-label={t`Column`}
        className="w-32"
        value={draft.columnId}
        options={table.columns.map((item) => ({ value: item.id, label: item.name }))}
        onValueChange={(columnId) => {
          const next = table.columns.find((item) => item.id === columnId);
          onChange({ columnId, op: next ? shownOp(next, "contains") : "contains", value: "" });
        }}
      />
      <OptionSelect
        aria-label={t`Condition`}
        className="w-32"
        value={column ? shownOp(column, draft.op) : draft.op}
        options={ops}
        onValueChange={(op) => onChange({ ...draft, op })}
      />
      {needsValue ? (
        column?.type === "checkbox" || column?.type === "select" ? (
          <OptionSelect
            aria-label={t`Value`}
            className="w-32"
            value={draft.value}
            options={
              column.type === "checkbox"
                ? [
                    { value: "true", label: t`Checked` },
                    { value: "false", label: t`Unchecked` },
                  ]
                : (column.options ?? []).map((option) => ({ value: option, label: option }))
            }
            onValueChange={(value) => onChange({ ...draft, value })}
          />
        ) : (
          <Input
            aria-label={t`Value`}
            className="w-32"
            type={column?.type === "date" ? "date" : "text"}
            value={draft.value}
            onChange={(event) => onChange({ ...draft, value: event.target.value })}
          />
        )
      ) : null}
      <Button variant="ghost" size="icon-sm" aria-label={t`Remove filter`} onClick={onRemove}>
        <X aria-hidden="true" />
      </Button>
    </li>
  );
}

export function TableFilters({
  table,
  drafts,
  onChange,
}: {
  table: DataTable;
  drafts: readonly FilterDraft[];
  onChange: (drafts: FilterDraft[]) => void;
}) {
  const first = table.columns[0];
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="secondary" size="sm" />}>
        <ListFilter data-icon="inline-start" aria-hidden="true" />
        <Trans>Filter</Trans>
        {drafts.length > 0 ? ` (${drafts.length})` : null}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto gap-3">
        <ul className="flex flex-col gap-2">
          {drafts.map((draft, index) => (
            <FilterRow
              // biome-ignore lint/suspicious/noArrayIndexKey: drafts have no id; rows are only added or removed
              key={index}
              table={table}
              draft={draft}
              onChange={(next) => onChange(drafts.map((item, i) => (i === index ? next : item)))}
              onRemove={() => onChange(drafts.filter((_, i) => i !== index))}
            />
          ))}
        </ul>
        {first ? (
          <Button
            variant="secondary"
            size="sm"
            className="self-start"
            onClick={() => onChange([...drafts, { columnId: first.id, op: "contains", value: "" }])}
          >
            <Plus data-icon="inline-start" aria-hidden="true" />
            <Trans>Add filter</Trans>
          </Button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
