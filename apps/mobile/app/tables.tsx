import type { DataTable, DataTableColumn } from "@lares/contracts";
import { useLingui } from "@lingui/react/macro";
import { useIsFocused } from "expo-router";
import { useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { LoadFailure } from "../components/ui/load-failure";
import { useSpaceChanges } from "../lib/api/roster-signals";
import { errorText } from "../lib/api/user-error";
import { useSideInsets } from "../lib/layout/side-insets";
import { native, useThemedStyles } from "../lib/native/native";
import { useScreenHeader } from "../lib/navigation/screen-header";
import { refreshRpcQueries, rpcQuery } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";
import { useBackToSettings } from "../lib/settings/back-to-settings";

function cellText(column: DataTableColumn, value: unknown, yes: string, no: string): string {
  if (value === undefined || value === null || value === "") return "";
  if (column.type === "checkbox") return value ? yes : no;
  if (Array.isArray(value)) return value.map(String).join(", ");
  return String(value);
}

/** View-only: tables are edited on the web and desktop apps, or by bots. */
export default function TablesScreen() {
  useBackToSettings();
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const sideInsets = useSideInsets();
  const [openId, setOpenId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const list = useScreenQuery(rpcQuery("tables/list", {}));
  const open = list.data?.find((table) => table.id === openId) ?? null;
  const rows = useScreenQuery(
    rpcQuery("tables/rows/query", { tableId: openId ?? "", limit: 200 }),
    {
      enabled: Boolean(open),
    },
  );
  useSpaceChanges(
    "tables",
    () => Promise.all([refreshRpcQueries("tables/list"), refreshRpcQueries("tables/rows/query")]),
    useIsFocused(),
  );
  useScreenHeader({ title: open ? open.name : t`Tables` });

  async function refresh() {
    setRefreshing(true);
    try {
      await Promise.all([list.refetch(), open ? rows.refetch() : undefined]);
    } finally {
      setRefreshing(false);
    }
  }

  if (!list.data) {
    return (
      <View style={[styles.centered, sideInsets]}>
        {list.error ? (
          <LoadFailure
            message={errorText(list.error, t`Try again.`)}
            onRetry={() => void list.refetch()}
          />
        ) : (
          <ActivityIndicator color={native.secondaryLabel} />
        )}
      </View>
    );
  }

  if (!open) {
    return (
      <FlatList<DataTable>
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        data={list.data}
        keyExtractor={(table) => table.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
        ListEmptyComponent={<Text style={styles.message}>{t`No tables yet`}</Text>}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => setOpenId(item.id)}
            style={styles.card}
          >
            <Text style={styles.title}>{item.name}</Text>
            <Text style={styles.detail}>{t`${item.rowCount} rows`}</Text>
          </Pressable>
        )}
      />
    );
  }

  return (
    <FlatList
      style={sideInsets}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      data={rows.data?.rows ?? []}
      keyExtractor={(row) => row.id}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
      ListHeaderComponent={
        <Pressable accessibilityRole="button" onPress={() => setOpenId(null)}>
          <Text style={styles.back}>{t`Back to tables`}</Text>
        </Pressable>
      }
      ListEmptyComponent={
        rows.data ? <Text style={styles.message}>{t`No rows yet`}</Text> : <ActivityIndicator />
      }
      renderItem={({ item }) => (
        <View style={styles.card}>
          {open.columns.map((column, index) => {
            const text = cellText(column, item.values[column.id], t`Checked`, t`Unchecked`);
            if (!text) return null;
            return (
              <Text key={column.id} style={index === 0 ? styles.title : styles.detail}>
                {index === 0 ? text : `${column.name}: ${text}`}
              </Text>
            );
          })}
        </View>
      )}
    />
  );
}

function createStyles() {
  return StyleSheet.create({
    centered: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 32,
      backgroundColor: native.groupedPage,
    },
    content: { padding: 16, gap: 10 },
    card: {
      gap: 4,
      padding: 14,
      borderRadius: 12,
      backgroundColor: native.groupedCell,
    },
    title: { color: native.label, fontSize: 17, fontWeight: "600" },
    detail: { color: native.secondaryLabel, fontSize: 15 },
    message: { color: native.secondaryLabel, fontSize: 17, textAlign: "center", marginTop: 24 },
    back: { color: native.label, fontSize: 17, paddingBottom: 6 },
  });
}
