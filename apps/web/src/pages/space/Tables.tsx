import type { DataTable, DataTableRow, DataTableSort } from "@lares/contracts";
import { DATA_TABLE_LIMITS } from "@lares/contracts";
import { followStream } from "@lares/core";
import {
  Button,
  buttonVariants,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Input,
  ListSearchInput,
  SectionHeading,
  Spinner,
  toast,
} from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, MoreHorizontal, Plus, Share2, Sheet } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { IconTooltip } from "../../components/IconTooltip";
import { Notice } from "../../components/Notice";
import { LinkedBotsMenu } from "../../components/tables/linked-bots-menu";
import { ColumnDialog, NewTableDialog, ShareDialog } from "../../components/tables/table-dialogs";
import type { FilterDraft } from "../../components/tables/table-filters";
import { TableFilters, toFilters } from "../../components/tables/table-filters";
import { TableGrid } from "../../components/tables/table-grid";
import { WindowChrome } from "../../components/WindowChrome";
import { desktopBridge } from "../../lib/platform/desktop";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { spaceChanged } from "../../lib/query/space-changes";
import { errorText } from "../../lib/query/user-error";
import { useAppRail } from "../shell/app-rail";

const PAGE_SIZE = 200;

export function TablesPage({
  beside,
}: {
  /** One table shown beside a chat, with the panel's own controls in place of navigation. */
  beside?: { tableId: string; controls: ReactNode; onClose: () => void };
} = {}) {
  const { t } = useLingui();
  const rail = useAppRail();
  const navigate = useNavigate();
  const params = useParams<{ tableId?: string }>();
  const tableId = beside ? beside.tableId : params.tableId;
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<
    "new" | "share" | "rename" | "delete" | { column: string | null } | null
  >(null);
  const [search, setSearch] = useState("");
  const [drafts, setDrafts] = useState<FilterDraft[]>([]);
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);

  const listQuery = useQuery({
    ...queries.tables.list.queryOptions(),
    refetchOnWindowFocus: "always",
  });
  const tables = listQuery.data ?? [];
  const table: DataTable | undefined = tables.find((item) => item.id === tableId);

  useEffect(() => {
    setSearch("");
    setDrafts([]);
    setSort(null);
    setLimit(PAGE_SIZE);
  }, [tableId]);

  const rowsInput = {
    tableId: table?.id ?? "",
    search: search.trim() || undefined,
    filters: table ? toFilters(table, drafts) : [],
    sort: sort ? [sort] : [],
    limit,
  };
  const rowsQuery = useQuery({
    ...queries.tables.rows.query.queryOptions({ input: rowsInput }),
    // One request answers only so many rows, so a longer list is read in parts.
    queryFn: async ({ signal }) => {
      const read: DataTableRow[] = [];
      for (;;) {
        const part = await queries.tables.rows.query.call(
          {
            ...rowsInput,
            offset: read.length,
            limit: Math.min(limit - read.length, DATA_TABLE_LIMITS.maxQueryRows),
          },
          { signal },
        );
        read.push(...part.rows);
        if (!part.rows.length || read.length >= Math.min(limit, part.total))
          return { rows: read, total: part.total };
      }
    },
    enabled: Boolean(table),
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: "always",
  });
  const rows = rowsQuery.data?.rows ?? [];

  const [liveUnavailable, setLiveUnavailable] = useState(false);
  useEffect(
    () =>
      followStream(
        (signal) => queries.notifications.subscribe.call(undefined, { signal }),
        (frame) => {
          if (frame.type !== "tables") return;
          setLiveUnavailable(false);
          void spaceChanged("tables", queryClient);
        },
        () => setLiveUnavailable(true),
      ),
    [queryClient, queries],
  );

  async function edit(run: () => Promise<unknown>) {
    try {
      await run();
    } catch (error) {
      toast.error(errorText(error, t`Could not save the change`));
    }
    await spaceChanged("tables", queryClient);
  }

  const removeTable = useSave({
    save: async (id: string, client) => client.tables.remove({ tableId: id }),
    failed: t`Could not delete the table`,
    onSaved: () => {
      setDialog(null);
      if (beside) beside.onClose();
      else navigate("/app/tables");
    },
  });

  async function exportCsv(current: DataTable) {
    try {
      const { csv } = await queries.tables.exportCsv.call({ tableId: current.id });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      link.download = `${current.name}.csv`;
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (error) {
      toast.error(errorText(error, t`Could not export the table`));
    }
  }

  const editableColumn =
    table && typeof dialog === "object" && dialog
      ? (table.columns.find((column) => column.id === dialog.column) ?? null)
      : null;

  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden bg-background text-foreground">
      <header
        className={`flex flex-wrap items-center gap-2 border-b py-3 pl-3 ${beside ? "pr-3" : "app-drag pr-[calc(0.75rem+var(--window-controls))] sm:gap-3 sm:pl-4"}`}
      >
        {desktopBridge() && !beside ? (
          <WindowChrome className={rail ? "md:hidden" : undefined} />
        ) : null}
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {beside ? null : (
            <IconTooltip label={table ? t`Back to tables` : t`Back`}>
              <Link
                to={table ? "/app/tables" : "/app"}
                aria-label={table ? t`Back to tables` : t`Back`}
                className={buttonVariants({
                  variant: "ghost",
                  size: "icon",
                  className: `app-no-drag text-muted-foreground ${table || !rail ? "" : "md:hidden"}`,
                })}
              >
                <ChevronLeft />
              </Link>
            </IconTooltip>
          )}
          <SectionHeading as="h2" variant="title" className="truncate">
            {table ? table.name : <Trans>Tables</Trans>}
          </SectionHeading>
        </div>
        <div className="app-no-drag flex items-center gap-2">
          {table ? (
            <>
              <LinkedBotsMenu table={table} />
              {table.permission === "write" ? (
                <IconTooltip label={t`Share with bots`}>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t`Share with bots`}
                    onClick={() => setDialog("share")}
                  >
                    <Share2 aria-hidden="true" />
                  </Button>
                </IconTooltip>
              ) : null}
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label={t`More`}
                  render={<Button variant="ghost" size="icon" />}
                >
                  <MoreHorizontal aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-44">
                  <DropdownMenuItem onClick={() => setDialog("rename")}>
                    <Trans>Rename</Trans>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void exportCsv(table)}>
                    <Trans>Export CSV</Trans>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setDialog("delete")}>
                    <Trans>Delete table</Trans>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          ) : beside ? null : (
            <Button size="sm" onClick={() => setDialog("new")}>
              <Plus data-icon="inline-start" aria-hidden="true" />
              <Trans>New table</Trans>
            </Button>
          )}
          {beside?.controls}
        </div>
      </header>

      <main className={`min-h-0 flex-1 overflow-y-auto ${beside ? "p-3" : "p-4 sm:p-6"}`}>
        {listQuery.error || (table && rowsQuery.error) ? (
          <Notice tone="error">{errorText(listQuery.error ?? rowsQuery.error)}</Notice>
        ) : liveUnavailable ? (
          <Notice tone="warning">
            <Trans>Live table updates are unavailable.</Trans>
          </Notice>
        ) : null}
        {listQuery.isPending ? (
          <div className="flex justify-center py-12">
            <Spinner />
          </div>
        ) : table ? (
          // As tall as the view at most, so the grid's scrollbars stay on screen.
          <div className="flex h-full min-h-72 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-full max-w-xs">
                <ListSearchInput
                  query={search}
                  setQuery={setSearch}
                  placeholder={t`Search rows`}
                  label={t`Search rows`}
                />
              </div>
              <TableFilters table={table} drafts={drafts} onChange={setDrafts} />
              <span className="ms-auto text-body-sm text-muted-foreground">
                <Trans>{rowsQuery.data?.total ?? table.rowCount} rows</Trans>
              </span>
            </div>
            <TableGrid
              table={table}
              rows={rows}
              sort={sort}
              onSort={setSort}
              onEditColumn={(column) => setDialog({ column })}
              onRemoveColumn={(columnId) =>
                void edit(() => queries.tables.removeColumn.call({ tableId: table.id, columnId }))
              }
              onAddColumn={() => setDialog({ column: null })}
              onAddRow={() =>
                void edit(() => queries.tables.rows.insert.call({ tableId: table.id, rows: [{}] }))
              }
              onChange={(rowId, columnId, value) =>
                void edit(() =>
                  queries.tables.rows.update.call({
                    tableId: table.id,
                    rowId,
                    values: { [columnId]: value },
                  }),
                )
              }
              onRemoveRow={(rowId) =>
                void edit(() =>
                  queries.tables.rows.remove.call({ tableId: table.id, rowIds: [rowId] }),
                )
              }
            />
            {(rowsQuery.data?.total ?? 0) > rows.length ? (
              <Button
                variant="secondary"
                size="sm"
                className="shrink-0 self-center"
                onClick={() => setLimit((current) => current + PAGE_SIZE)}
              >
                <Trans>Show more</Trans>
              </Button>
            ) : null}
          </div>
        ) : tableId ? (
          <Notice tone="warning">
            <Trans>This table was deleted or is not shared with you.</Trans>
          </Notice>
        ) : tables.length === 0 ? (
          <Empty className="py-16">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Sheet aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>
                <Trans>No tables yet</Trans>
              </EmptyTitle>
              <EmptyDescription>
                <Trans>
                  Make a table for job applications, expenses or anything your bots track.
                </Trans>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="mx-auto grid max-w-4xl grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {tables.map((item) => (
              <Link
                key={item.id}
                to={`/app/tables/${encodeURIComponent(item.id)}`}
                className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent/50"
              >
                <span className="truncate text-body font-medium text-foreground">{item.name}</span>
                <span className="text-body-sm text-muted-foreground">
                  <Trans>{item.rowCount} rows</Trans>
                </span>
              </Link>
            ))}
          </div>
        )}
      </main>

      {dialog === "new" ? (
        <NewTableDialog
          onClose={() => setDialog(null)}
          onCreated={(created) => {
            setDialog(null);
            navigate(`/app/tables/${encodeURIComponent(created.id)}`);
          }}
        />
      ) : null}
      {table && dialog === "share" ? (
        <ShareDialog table={table} onClose={() => setDialog(null)} />
      ) : null}
      {table && typeof dialog === "object" && dialog ? (
        <ColumnDialog table={table} column={editableColumn} onClose={() => setDialog(null)} />
      ) : null}
      {table && dialog === "rename" ? (
        <RenameDialog table={table} onClose={() => setDialog(null)} />
      ) : null}
      {table && dialog === "delete" ? (
        <ConfirmDialog
          title={<Trans>Delete {table.name}?</Trans>}
          confirmLabel={<Trans>Delete</Trans>}
          busy={removeTable.pending}
          onCancel={() => setDialog(null)}
          onConfirm={() => removeTable.run(table.id)}
        />
      ) : null}
    </div>
  );
}

function RenameDialog({ table, onClose }: { table: DataTable; onClose: () => void }) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [name, setName] = useState(table.name);
  const save = useSave({
    save: async (_: undefined, client) =>
      client.tables.update({ tableId: table.id, name: name.trim() }),
    failed: t`Could not rename the table`,
    onSaved: () => {
      void spaceChanged("tables", queryClient);
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            <Trans>Rename</Trans>
          </DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) save.run(undefined);
          }}
        >
          <Input
            aria-label={t`Name`}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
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
