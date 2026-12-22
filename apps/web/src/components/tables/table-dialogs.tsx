import type { DataTable, DataTableColumn, DataTableColumnType } from "@lares/contracts";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  toast,
} from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { spaceChanged } from "../../lib/query/space-changes";
import { useColumnTypeOptions } from "./table-labels";

export function NewTableDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (table: DataTable) => void;
}) {
  const { t } = useLingui();
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const create = useSave({
    save: async (_: undefined, client) =>
      file
        ? client.tables.importCsv({ name: name.trim(), csv: await file.text() })
        : client.tables.create({ name: name.trim(), columns: [{ name: t`Name`, type: "text" }] }),
    failed: t`Could not create the table`,
    onSaved: onCreated,
  });
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            <Trans>New table</Trans>
          </DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) create.run(undefined);
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="new-table-name">
                <Trans>Name</Trans>
              </FieldLabel>
              <Input
                id="new-table-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t`Job applications`}
                required
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="new-table-csv">
                <Trans>Import a CSV file (optional)</Trans>
              </FieldLabel>
              <Input
                id="new-table-csv"
                type="file"
                accept=".csv,text/csv"
                onChange={(event) => {
                  const picked = event.target.files?.[0] ?? null;
                  setFile(picked);
                  if (picked && !name.trim()) setName(picked.name.replace(/\.csv$/i, ""));
                }}
              />
            </Field>
          </FieldGroup>
          <DialogFooter className="pt-4">
            <Button type="button" variant="secondary" onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type="submit" disabled={create.pending || !name.trim()}>
              <Trans>Create</Trans>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Adds a column, or edits one: its name, its type (cells that do not fit are emptied) or options. */
export function ColumnDialog({
  table,
  column,
  onClose,
}: {
  table: DataTable;
  column: DataTableColumn | null;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const queries = useSpaceQueries();
  const types = useColumnTypeOptions();
  const tables = useQuery(queries.tables.list.queryOptions());
  const [name, setName] = useState(column?.name ?? "");
  const [type, setType] = useState<DataTableColumnType>(column?.type ?? "text");
  const [options, setOptions] = useState((column?.options ?? []).join(", "));
  const [linkTableId, setLinkTableId] = useState(column?.linkTableId ?? table.id);
  const hasOptions = type === "select" || type === "multi_select";
  const optionList = options
    .split(",")
    .map((option) => option.trim())
    .filter(Boolean);
  const save = useSave({
    save: async (_: undefined, client) => {
      const extra = {
        options: hasOptions && optionList.length ? optionList : undefined,
        linkTableId: type === "link" ? linkTableId : undefined,
      };
      if (!column)
        return client.tables.addColumn({ tableId: table.id, name: name.trim(), type, ...extra });
      return client.tables.updateColumn({
        tableId: table.id,
        columnId: column.id,
        name: name.trim(),
        type,
        ...extra,
      });
    },
    failed: t`Could not save the column`,
    onSaved: (result) => {
      if (result.lost > 0) toast(t`Some cells did not fit the new type and were emptied`);
      void spaceChanged("tables", queryClient);
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {column ? <Trans>Edit column</Trans> : <Trans>Add column</Trans>}
          </DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) save.run(undefined);
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="column-name">
                <Trans>Name</Trans>
              </FieldLabel>
              <Input
                id="column-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="column-type">
                <Trans>Type</Trans>
              </FieldLabel>
              <OptionSelect id="column-type" value={type} options={types} onValueChange={setType} />
            </Field>
            {hasOptions ? (
              <Field>
                <FieldLabel htmlFor="column-options">
                  <Trans>Options, separated by commas</Trans>
                </FieldLabel>
                <Input
                  id="column-options"
                  value={options}
                  onChange={(event) => setOptions(event.target.value)}
                />
              </Field>
            ) : null}
            {type === "link" ? (
              <Field>
                <FieldLabel htmlFor="column-link">
                  <Trans>Table to link to</Trans>
                </FieldLabel>
                <OptionSelect
                  id="column-link"
                  value={linkTableId}
                  options={(tables.data ?? []).map((item) => ({
                    value: item.id,
                    label: item.name,
                  }))}
                  onValueChange={setLinkTableId}
                />
              </Field>
            ) : null}
          </FieldGroup>
          <DialogFooter className="pt-4">
            <Button type="button" variant="secondary" onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type="submit" disabled={save.pending || !name.trim()}>
              <Trans>Save</Trans>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type Level = "none" | "read" | "write";

/** Which bots can open this table. A bot without its own entry follows "All bots". */
export function ShareDialog({ table, onClose }: { table: DataTable; onClose: () => void }) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const queries = useSpaceQueries();
  const bots = useQuery(queries.bots.list.queryOptions());
  const access = useQuery(queries.tables.botAccess.queryOptions({ input: { tableId: table.id } }));
  const set = async (input: { botId?: string; permission?: Level; defaultAccess?: Level }) => {
    try {
      await queries.tables.setBotAccess.call({
        tableId: table.id,
        botId: input.botId,
        permission: input.permission,
        defaultAccess: input.defaultAccess === "none" ? null : input.defaultAccess,
      });
      await spaceChanged("tables", queryClient);
      await access.refetch();
    } catch {
      toast.error(t`Could not change who can use this table`);
    }
  };
  const defaultLevel: Level = access.data?.defaultAccess ?? "none";
  const levelOf = (botId: string): Level =>
    access.data?.bots.find((entry) => entry.botId === botId)?.permission ?? defaultLevel;
  const row = (key: string, label: string, level: Level, change: (level: Level) => void) => (
    <li key={key} className="flex items-center gap-4 py-2">
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <div className="flex items-center gap-2 text-body-sm">
        <Checkbox
          aria-label={t`View ${label}`}
          checked={level !== "none"}
          onCheckedChange={(checked) => change(checked ? "read" : "none")}
        />
        <Trans>View</Trans>
      </div>
      <div className="flex items-center gap-2 text-body-sm">
        <Checkbox
          aria-label={t`Edit ${label}`}
          checked={level === "write"}
          onCheckedChange={(checked) => change(checked ? "write" : "read")}
        />
        <Trans>Edit</Trans>
      </div>
    </li>
  );
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            <Trans>Share with bots</Trans>
          </DialogTitle>
        </DialogHeader>
        <ul className="divide-y divide-border">
          {row("all", t`All bots`, defaultLevel, (level) => void set({ defaultAccess: level }))}
          {(bots.data ?? []).map((bot) =>
            row(
              bot.id,
              bot.name,
              levelOf(bot.id),
              (level) => void set({ botId: bot.id, permission: level }),
            ),
          )}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
