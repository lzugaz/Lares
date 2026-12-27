import { Group, Rectangle } from "@expo/ui/swift-ui";
import type { ViewModifier } from "@expo/ui/swift-ui/modifiers";
import {
  foregroundStyle,
  frame,
  listRowBackground,
  listRowInsets,
  listRowSeparator,
  onAppear,
  onDisappear,
  onGeometryChange,
  onScrollPhaseChange,
  refreshable,
  scrollContentBackground,
} from "@expo/ui/swift-ui/modifiers";
import type { ReactNode } from "react";
import { useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AvatarViewport } from "../../lib/bots/avatar-life";
import { readableGutters } from "../../lib/layout/adaptive-layout";
import { useFloatingHeaderInset, useTopBarInset } from "../../lib/layout/floating-header";
import { native } from "../../lib/native/native";
import { NativeInsetList } from "../native/native-inset-list";
import { NativeListRowContext } from "../native/native-list-row";
import { NativeRow } from "../native/native-row";
import type { OpenSwipe } from "./inbox-swipe-context";
import { InboxSwipeContext } from "./inbox-swipe-context";
import type { NativeInboxListProps } from "./native-inbox-list";

/** Rows scrolled out of view freeze their avatars, as the list's visible rows tell it. */
function useVisibleRows(viewport: AvatarViewport) {
  const [visible] = useState(() => new Set<string>());
  return (key: string): ViewModifier[] => [
    onAppear(() => {
      visible.add(key);
      viewport.update(visible);
    }),
    onDisappear(() => {
      visible.delete(key);
      viewport.update(visible);
    }),
  ];
}

/**
 * The iOS inbox as one SwiftUI list: system scrolling, pull to refresh, and each chat row's swipe
 * actions and context menu as rows of this list. Row content stays the shared React Native rows.
 */
export function NativeInboxList<Item>({
  data,
  keyExtractor,
  renderItem,
  header,
  empty,
  sideInsets,
  width,
  avatarViewport,
  onRefresh,
}: NativeInboxListProps<Item>) {
  const openSwipe = useRef<OpenSwipe | null>(null);
  const floatingHeader = useFloatingHeaderInset() > 0;
  const headerInset = useTopBarInset();
  const { bottom } = useSafeAreaInsets();
  const visibility = useVisibleRows(avatarViewport);
  const column = readableGutters(width, sideInsets);
  // The last spacer measures the native row width while it is visible. When it scrolls out of
  // view, use the change in the inbox column's usable width. A status bar on the chat side can
  // change the window's safe area during rotation without taking space from this pane.
  const room = width - column.left - column.right;
  const [measured, setMeasured] = useState<{ row: number; room: number }>();
  const rowWidth = measured && measured.row + room - measured.room;
  const rowInsets = listRowInsets({
    top: 0,
    leading: column.left - sideInsets.left,
    bottom: 0,
    trailing: column.right - sideInsets.right,
  });
  const rowModifiers = (key: string): ViewModifier[] => [
    rowInsets,
    listRowSeparator("hidden"),
    listRowBackground(native.page),
    ...visibility(key),
  ];
  const rowContext = (key: string) => ({ modifiers: rowModifiers(key), width: rowWidth });
  // Content around the rows (the activity strip, errors, the end of the list): hosted as is.
  const hosted = (key: string, content: ReactNode) => (
    <NativeListRowContext.Provider key={key} value={rowContext(key)}>
      <NativeRow>{content}</NativeRow>
    </NativeListRowContext.Provider>
  );
  // Under the floating header the list ignores the top and bottom safe area, so it adds both.
  const spacer = (key: string, height: number, measure?: ViewModifier) =>
    height > 0 ? (
      <Group
        key={key}
        modifiers={[rowInsets, listRowSeparator("hidden"), listRowBackground(native.page)]}
      >
        <Rectangle
          modifiers={[
            foregroundStyle(native.page),
            frame({ height }),
            ...(measure ? [measure] : []),
          ]}
        />
      </Group>
    ) : null;
  const showEmpty = data.length === 0 && Boolean(empty);
  const list = (
    <NativeInsetList
      variant="plain"
      background={native.page}
      modifiers={[
        scrollContentBackground("hidden"),
        refreshable(onRefresh),
        onScrollPhaseChange((phase) => {
          if (phase === "interacting") openSwipe.current?.close();
        }),
      ]}
    >
      {spacer("top", headerInset)}
      {/* Rows wait for the measured width: one laid out before it keeps its first size. */}
      {rowWidth === undefined ? null : (
        <>
          {header ? hosted("header", header) : null}
          {showEmpty ? hosted("empty", empty) : null}
          {data.map((item) => {
            const key = keyExtractor(item);
            return (
              <NativeListRowContext.Provider key={key} value={rowContext(key)}>
                {renderItem({ item })}
              </NativeListRowContext.Provider>
            );
          })}
        </>
      )}
      {spacer(
        "bottom",
        floatingHeader ? bottom + 32 : 32,
        onGeometryChange((frame) => {
          if (frame.width > 0)
            setMeasured((current) =>
              current?.row === frame.width && current.room === room
                ? current
                : { row: frame.width, room },
            );
        }),
      )}
    </NativeInsetList>
  );
  return (
    <View style={{ flex: 1 }}>
      <InboxSwipeContext.Provider value={openSwipe}>{list}</InboxSwipeContext.Provider>
    </View>
  );
}
