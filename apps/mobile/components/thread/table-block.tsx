import type { TableBlock } from "@lares/contracts";
import {
  cellTone,
  clipCellText,
  columnAlign,
  formatCell,
  hasCutCells,
  tableColumnSizes,
  tableTotals,
} from "@lares/core";
import { fontWeight, typeScale } from "@lares/ui-tokens";
import { Trans, useLingui } from "@lingui/react/macro";
import { Fragment, useMemo, useState } from "react";
import type { TextStyle } from "react-native";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useMobileTokens } from "../../lib/native/native";

/** Rows drawn at first; "Show more" adds the same again. */
const MOBILE_ROWS = 20;
/**
 * Columns share a wider card equally; a table with more of them than fit scrolls sideways. Three
 * fit the card on a 375 pt wide iPhone. A column of longer text is wider, so it stays readable.
 */
const COLUMN_WIDTHS = { short: 96, medium: 152, long: 216 } as const;

function CellText({ text, style }: { text: string; style: TextStyle[] }) {
  const tokens = useMobileTokens();
  const [open, setOpen] = useState(false);
  const clipped = clipCellText(text);
  if (clipped === null) return <Text style={style}>{text}</Text>;
  return (
    <>
      <Text style={style} selectable>
        {open ? text : clipped}
      </Text>
      <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setOpen((old) => !old)}>
        <Text style={[styles.more, { color: tokens.mutedForeground }]}>
          {open ? <Trans>Show less</Trans> : <Trans>Show more</Trans>}
        </Text>
      </Pressable>
    </>
  );
}

/** A read-only table card: rows a screenful at a time, and the totals. */
export function TableBlockView({ block }: { block: TableBlock }) {
  const { t, i18n } = useLingui();
  const tokens = useMobileTokens();
  const groupIndex = block.columns.findIndex((column) => column.name === block.groupBy);
  const columns = block.columns.flatMap((column, index) =>
    index === groupIndex ? [] : [{ column, index }],
  );
  const [limit, setLimit] = useState(MOBILE_ROWS);
  const sizes = useMemo(() => tableColumnSizes(block), [block]);
  const rows = block.rows.slice(0, limit);
  const total = block.rows.length + (block.truncated ?? 0);
  const totals = block.totals ? tableTotals(block.columns, block.rows, block.totals) : null;
  const toneColor = {
    good: tokens.success,
    bad: tokens.destructive,
    neutral: tokens.mutedForeground,
  };
  const textAlign = (align: "start" | "center" | "end") =>
    align === "end" ? "right" : align === "center" ? "center" : "left";
  const cells = (row: readonly (string | number | boolean | null)[], bold = false) =>
    columns.map(({ column, index }) => {
      const cell = row[index] ?? null;
      const tone = bold ? undefined : cellTone(cell, column, block.highlight);
      const size = sizes[index] ?? "short";
      return (
        <View
          key={column.name}
          style={[styles.cell, { width: typeof size === "number" ? size : COLUMN_WIDTHS[size] }]}
        >
          <CellText
            text={formatCell(cell, column, i18n.locale)}
            style={[
              styles.text,
              {
                textAlign: textAlign(columnAlign(column)),
                color: tone ? toneColor[tone] : tokens.foreground,
                fontWeight: bold ? fontWeight.semibold : fontWeight.regular,
              },
            ]}
          />
        </View>
      );
    });
  return (
    <View style={[styles.card, { backgroundColor: tokens.card, borderColor: tokens.border }]}>
      {block.title ? (
        <Text style={[styles.title, { color: tokens.foreground }]}>{block.title}</Text>
      ) : null}
      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.grid}
      >
        <View style={[styles.row, { borderBottomColor: tokens.border }]}>
          {columns.map(({ column, index }) => {
            const size = sizes[index] ?? "short";
            return (
              <View
                key={column.name}
                style={[
                  styles.cell,
                  { width: typeof size === "number" ? size : COLUMN_WIDTHS[size] },
                ]}
              >
                <Text
                  style={[
                    styles.text,
                    styles.head,
                    { color: tokens.mutedForeground, textAlign: textAlign(columnAlign(column)) },
                  ]}
                >
                  {column.label}
                </Text>
              </View>
            );
          })}
        </View>
        {rows.map((row, index) => {
          const group = block.columns[groupIndex];
          const startsGroup =
            group && (index === 0 || rows[index - 1]?.[groupIndex] !== row[groupIndex]);
          return (
            <Fragment key={index}>
              {startsGroup ? (
                <Text style={[styles.group, { color: tokens.foreground }]}>
                  {formatCell(row[groupIndex] ?? null, group, i18n.locale) || "–"}
                </Text>
              ) : null}
              <View style={styles.row}>{cells(row)}</View>
            </Fragment>
          );
        })}
        {totals ? (
          <View style={[styles.row, { borderTopColor: tokens.border, borderTopWidth: 1 }]}>
            {cells(totals, true)}
          </View>
        ) : null}
      </ScrollView>
      {total > rows.length ? (
        <View style={styles.footer}>
          <Text style={[styles.note, { color: tokens.mutedForeground }]}>
            {t`Showing ${rows.length.toLocaleString(i18n.locale)} of ${total.toLocaleString(i18n.locale)} rows`}
          </Text>
          {block.rows.length > rows.length ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => setLimit((old) => old + MOBILE_ROWS)}
            >
              <Text style={[styles.note, { color: tokens.foreground }]}>
                <Trans>Show more</Trans>
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {hasCutCells(block) ? (
        <Text style={[styles.note, { color: tokens.mutedForeground }]}>
          <Trans>Some cell text was cut</Trans>
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  title: { ...typeScale.cardTitle, fontWeight: fontWeight.semibold, padding: 16, paddingBottom: 8 },
  grid: { flexDirection: "column", flexGrow: 1 },
  row: {
    flexDirection: "row",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "transparent",
  },
  cell: {
    // Not flexBasis: a sideways scroller has no width of its own, so Yoga would size each cell
    // by its text and the columns of one row would not line up with the next.
    flexGrow: 1,
    flexShrink: 0,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  text: typeScale.secondary,
  group: {
    ...typeScale.footnote,
    fontWeight: fontWeight.semibold,
    paddingHorizontal: 12,
    paddingTop: 12,
  },
  head: { ...typeScale.footnote, fontWeight: fontWeight.medium },
  more: { ...typeScale.footnote, fontWeight: fontWeight.medium, paddingTop: 4 },
  footer: { flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap" },
  note: { ...typeScale.footnote, padding: 12 },
});
