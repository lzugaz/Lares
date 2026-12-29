import type { TableBlock } from "@lares/contracts";
import { cellTone, columnAlign, formatCell, tableTotals } from "@lares/core";
import { fontWeight, typeScale } from "@lares/ui-tokens";
import { useLingui } from "@lingui/react/macro";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useMobileTokens } from "../../lib/native/native";

/** Rows drawn on the phone; sorting, filtering and downloads are on the web. */
const MOBILE_ROWS = 20;
/**
 * Columns share a wider card equally; a table with more of them than fit scrolls sideways. Three
 * fit the card on a 375 pt wide iPhone.
 */
const MIN_COLUMN_WIDTH = 96;

/** A read-only table card: the first rows, the totals, and a note when rows are left out. */
export function TableBlockView({ block }: { block: TableBlock }) {
  const { t, i18n } = useLingui();
  const tokens = useMobileTokens();
  const groupIndex = block.columns.findIndex((column) => column.name === block.groupBy);
  const columns = block.columns.flatMap((column, index) =>
    index === groupIndex ? [] : [{ column, index }],
  );
  const rows = block.rows.slice(0, MOBILE_ROWS);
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
      return (
        <Text
          key={column.name}
          numberOfLines={4}
          style={[
            styles.cell,
            {
              textAlign: textAlign(columnAlign(column)),
              color: tone ? toneColor[tone] : tokens.foreground,
              fontWeight: bold ? fontWeight.semibold : fontWeight.regular,
            },
          ]}
        >
          {formatCell(cell, column, i18n.locale)}
        </Text>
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
          {columns.map(({ column }) => (
            <Text
              key={column.name}
              numberOfLines={2}
              style={[
                styles.cell,
                styles.head,
                { color: tokens.mutedForeground, textAlign: textAlign(columnAlign(column)) },
              ]}
            >
              {column.label}
            </Text>
          ))}
        </View>
        {rows.map((row, index) => (
          <View key={index} style={styles.row}>
            {cells(row)}
          </View>
        ))}
        {totals ? (
          <View style={[styles.row, { borderTopColor: tokens.border, borderTopWidth: 1 }]}>
            {cells(totals, true)}
          </View>
        ) : null}
      </ScrollView>
      {total > rows.length ? (
        <Text style={[styles.note, { color: tokens.mutedForeground }]}>
          {t`Showing ${rows.length} of ${total} rows. Open this chat on the web to sort, filter and download.`}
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
    ...typeScale.secondary,
    // Not flexBasis: a sideways scroller has no width of its own, so Yoga would size each cell
    // by its text and the columns of one row would not line up with the next.
    width: MIN_COLUMN_WIDTH,
    flexGrow: 1,
    flexShrink: 0,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  head: { ...typeScale.footnote, fontWeight: fontWeight.medium },
  note: { ...typeScale.footnote, padding: 12 },
});
