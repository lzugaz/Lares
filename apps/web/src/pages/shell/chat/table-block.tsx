import { useLinkPrompt } from "@lares/chat-ui/web";
import type { TableBlock, TableCell, TableColumn } from "@lares/contracts";
import type { TableSort } from "@lares/core";
import {
  cellTone,
  columnAlign,
  formatCell,
  linkParts,
  nextTableSort,
  productLinkHref,
  tableToDelimited,
  tableTotals,
  tableToXlsx,
  viewTableRows,
} from "@lares/core";
import {
  Button,
  CopyTextFallback,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  useCopyText,
} from "@lares/ui-web";
import { cn } from "@lares/ui-web/lib/utils";
import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowDown, ArrowUp, Check, Copy, Download, PanelRight } from "lucide-react";
import { Fragment, useMemo, useRef, useState } from "react";
import { IconTooltip } from "../../../components/IconTooltip";
import { downloadArtifactBytes } from "../../../lib/pages/artifact-open";
import { useSideView } from "../../../lib/side-view/side-view";

/** Rows drawn at first; "Show more" adds the same again so a long table stays quick. */
const PAGE_ROWS = 100;
/** Past this many rows the card offers a filter. */
const FILTER_FROM = 10;

const TONE_CLASS = {
  good: "text-success",
  bad: "text-destructive",
  neutral: "text-muted-foreground",
} as const;

function Cell({
  cell,
  column,
  locale,
  tone,
}: {
  cell: TableCell;
  column: TableColumn;
  locale: string;
  tone: keyof typeof TONE_CLASS | undefined;
}) {
  const text = formatCell(cell, column, locale);
  if (column.format === "link" && typeof cell === "string") {
    const href = productLinkHref(linkParts(cell)?.href);
    if (href) {
      return (
        <a
          href={href}
          target="_blank"
          rel="noreferrer noopener"
          className="text-link underline-offset-2 hover:underline"
        >
          {text}
        </a>
      );
    }
  }
  if (column.format === "badge" && text) {
    return (
      <span
        className={cn(
          "rounded-full bg-secondary px-2 py-0.5 text-caption",
          tone ? TONE_CLASS[tone] : "text-foreground",
        )}
      >
        {text}
      </span>
    );
  }
  return <span className={tone ? TONE_CLASS[tone] : undefined}>{text}</span>;
}

/** A table the bot sent: sortable, filterable, and copyable into a spreadsheet. */
export function TableBlockView({
  block,
  fill = false,
}: {
  block: TableBlock;
  /** Shown in the panel beside the chat: the whole height, under the panel's own title. */
  fill?: boolean;
}) {
  const sideView = useSideView();
  const { t, i18n } = useLingui();
  const locale = i18n.locale;
  const container = useRef<HTMLDivElement>(null);
  const linkDialog = useLinkPrompt(container);
  const [copied, copy, copyFailed, resetCopy, copyFailedText] = useCopyText();
  const [sort, setSort] = useState<TableSort>(block.sort ?? null);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_ROWS);
  const rows = useMemo(
    () => viewTableRows(block, { query, sort, locale }),
    [block, query, sort, locale],
  );
  const groupIndex = block.columns.findIndex((column) => column.name === block.groupBy);
  const shownColumns = block.columns.flatMap((column, index) =>
    index === groupIndex ? [] : [{ column, index }],
  );
  const visible = rows.slice(0, limit);
  const totals = block.totals ? tableTotals(block.columns, rows, block.totals) : null;
  const averages = block.totals?.length && block.totals.every((total) => total.op === "avg");
  const omitted = block.truncated ?? 0;
  const filterable = block.rows.length > FILTER_FROM;

  const head = (
    <div className="flex min-h-9 items-center gap-2 px-3 pt-2">
      <div className="min-w-0 flex-1 truncate text-label font-medium text-foreground">
        {fill ? null : block.title}
      </div>
      {filterable ? (
        <Input
          size="sm"
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            setLimit(PAGE_ROWS);
          }}
          placeholder={t`Filter rows`}
          aria-label={t`Filter rows`}
          className="w-32 min-w-0 sm:w-40"
        />
      ) : null}
      {sideView && !fill ? (
        <IconTooltip label={t`Open beside chat`}>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label={t`Open beside chat`}
            onClick={() => sideView.open({ kind: "block", block })}
          >
            <PanelRight />
          </Button>
        </IconTooltip>
      ) : null}
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground"
        aria-label={copied ? t`Copied` : t`Copy table`}
        onClick={() => void copy(tableToDelimited(block.columns, rows, "\t"))}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t`Download table`}
          render={<Button variant="ghost" size="icon-sm" className="text-muted-foreground" />}
        >
          <Download />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onClick={() =>
              // The byte order mark makes spreadsheet apps read the file as UTF-8.
              downloadArtifactBytes(
                "table.csv",
                "text/csv;charset=utf-8",
                new TextEncoder().encode(`\uFEFF${tableToDelimited(block.columns, rows, ",")}`),
              )
            }
          >
            <Trans>CSV</Trans>
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() =>
              downloadArtifactBytes(
                "table.xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                tableToXlsx({ title: block.title, columns: block.columns, rows }),
              )
            }
          >
            <Trans>Excel</Trans>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  return (
    <div
      ref={container}
      data-testid="table-block"
      className={cn(
        "w-full min-w-0 overflow-hidden border-border bg-card",
        fill ? "flex min-h-0 flex-1 flex-col" : "max-w-[720px] rounded-2xl border",
      )}
    >
      {linkDialog}
      <CopyTextFallback
        open={copyFailed}
        onOpenChange={resetCopy}
        text={copyFailedText}
        label={t`Copy table`}
      />
      {block.title || filterable || block.rows.length > 0 ? head : null}
      <div
        className={cn(
          "overflow-auto px-1 pt-1",
          fill ? "min-h-0 flex-1" : "max-h-[min(26rem,55dvh)]",
          !totals && "pb-1",
        )}
      >
        <table className="w-full min-w-max border-separate border-spacing-0 text-body-sm">
          <thead>
            <tr>
              {shownColumns.map(({ column }, position) => {
                const sorted = sort?.column === column.name ? sort : null;
                const align = columnAlign(column);
                return (
                  <th
                    key={column.name}
                    scope="col"
                    aria-sort={sorted ? (sorted.desc ? "descending" : "ascending") : undefined}
                    className={cn(
                      "sticky top-0 z-10 border-b border-border bg-card p-0 font-medium text-label text-muted-foreground",
                      position === 0 && "start-0 z-20",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setSort(nextTableSort(sort, column.name))}
                      className={cn(
                        "group flex w-full items-center gap-1 px-2.5 py-1.5 outline-none hover:text-foreground focus-visible:text-foreground",
                        align === "end" && "flex-row-reverse text-end",
                        align === "center" && "justify-center",
                      )}
                    >
                      <span className="truncate">{column.label}</span>
                      {sorted ? (
                        sorted.desc ? (
                          <ArrowDown className="size-3 shrink-0 text-foreground" aria-hidden />
                        ) : (
                          <ArrowUp className="size-3 shrink-0 text-foreground" aria-hidden />
                        )
                      ) : (
                        <ArrowUp
                          className="size-3 shrink-0 opacity-0 group-hover:opacity-40 group-focus-visible:opacity-40"
                          aria-hidden
                        />
                      )}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, rowIndex) => {
              const group = groupIndex >= 0 ? String(row[groupIndex] ?? "") : null;
              const previous = visible[rowIndex - 1];
              const startsGroup =
                group !== null && (!previous || String(previous[groupIndex] ?? "") !== group);
              return (
                <Fragment key={rowIndex}>
                  {startsGroup ? (
                    <tr>
                      <th
                        colSpan={shownColumns.length}
                        scope="colgroup"
                        className="start-0 bg-card px-2.5 pb-1 pt-3 text-start text-label font-medium text-foreground"
                      >
                        {formatCell(
                          row[groupIndex] ?? null,
                          block.columns[groupIndex] as TableColumn,
                          locale,
                        ) || "–"}
                      </th>
                    </tr>
                  ) : null}
                  <tr className="bg-card even:bg-[color-mix(in_oklab,var(--foreground)_4%,var(--card))] hover:bg-[color-mix(in_oklab,var(--foreground)_9%,var(--card))]">
                    {shownColumns.map(({ column, index }, position) => {
                      const cell = row[index] ?? null;
                      const align = columnAlign(column);
                      const text = formatCell(cell, column, locale);
                      return (
                        <td
                          key={column.name}
                          title={text.length > 32 ? text : undefined}
                          className={cn(
                            "max-w-[28ch] truncate whitespace-nowrap bg-inherit px-2.5 py-1.5 text-foreground",
                            align === "end" && "text-end tabular-nums",
                            align === "center" && "text-center",
                            position === 0 && "sticky start-0 z-[5] font-medium",
                            position === 0 && "rounded-s-md",
                            position === shownColumns.length - 1 && "rounded-e-md",
                          )}
                        >
                          <Cell
                            cell={cell}
                            column={column}
                            locale={locale}
                            tone={cellTone(cell, column, block.highlight)}
                          />
                        </td>
                      );
                    })}
                  </tr>
                </Fragment>
              );
            })}
            {visible.length === 0 ? (
              <tr>
                <td
                  colSpan={shownColumns.length}
                  className="px-2.5 py-4 text-center text-muted-foreground"
                >
                  <Trans>No rows match</Trans>
                </td>
              </tr>
            ) : null}
          </tbody>
          {totals && visible.length > 0 ? (
            <tfoot>
              <tr>
                {shownColumns.map(({ column, index }, position) => {
                  const total = totals[index] ?? null;
                  const align = columnAlign(column);
                  return (
                    <td
                      key={column.name}
                      className={cn(
                        "sticky bottom-0 border-t border-border bg-card px-2.5 py-1.5 font-medium text-foreground",
                        align === "end" && "text-end tabular-nums",
                        position === 0 && "start-0 z-[5]",
                      )}
                    >
                      {total !== null ? (
                        formatCell(total, column, locale)
                      ) : position === 0 ? (
                        averages ? (
                          <Trans>Average</Trans>
                        ) : (
                          <Trans>Total</Trans>
                        )
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      {rows.length > visible.length || omitted > 0 ? (
        <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-1.5 text-caption text-muted-foreground">
          <span>
            {t`Showing ${visible.length.toLocaleString(locale)} of ${(rows.length + (query ? 0 : omitted)).toLocaleString(locale)} rows`}
          </span>
          {rows.length > visible.length ? (
            <Button variant="text" size="xs" onClick={() => setLimit((old) => old + PAGE_ROWS)}>
              <Trans>Show more</Trans>
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
