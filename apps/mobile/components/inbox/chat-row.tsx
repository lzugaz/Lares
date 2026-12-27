import { isRunWorking, lastMessageTime } from "@lares/core";
import { botColors, typeScale } from "@lares/ui-tokens";
import { useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { memo, useSyncExternalStore } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { androidRipple } from "../../lib/appearance/ripple";
import { AvatarRow } from "../../lib/bots/avatar-life";
import { mobileLogoAvatarActivity } from "../../lib/bots/logo-avatar-activity";
import { useDateLocale } from "../../lib/i18n/i18n";
import type { ChatListItem } from "../../lib/inbox/chat-list";
import { formatThreadTime } from "../../lib/inbox/inbox";
import type { InboxRowAction } from "../../lib/inbox/inbox-swipe";
import { INBOX_ROW_ACTIONS, inboxRowActionList } from "../../lib/inbox/inbox-swipe";
import { botNeedsAttention } from "../../lib/inbox/needs-attention";
import { previewSnippet } from "../../lib/messages/preview";
import { native, useThemedStyles } from "../../lib/native/native";
import { BotAvatar } from "../bots/bot-avatar";
import { GroupAvatar } from "../bots/group-avatar";
import { NativeSymbol } from "../native/native-symbol";
import { DragSafePressable } from "../ui/drag-safe-pressable";

const FALLBACK_COLOR = botColors[3];
const AVATAR_SIZE = 52;

export function ChatAvatar({ item, size }: { item: ChatListItem; size: number }) {
  return item.kind === "bot" ? (
    <BotAvatar
      color={item.chat.color || FALLBACK_COLOR}
      avatarSet={item.chat.avatarSet}
      identity={item.chat.id}
      size={size}
      status={item.chat.status}
      motion="lazy"
    />
  ) : (
    <GroupAvatar members={item.chat.members} size={size} />
  );
}

/** One chat as Messages lists it: who, the last line, when, and a dot while unread. */
export const ChatRow = memo(function ChatRow({
  item,
  day,
  onPress,
  onLongPress,
  onAction,
}: {
  item: ChatListItem;
  /** Today, so a row redraws when its time's wording changes. */
  day: number;
  onPress: (item: ChatListItem) => void;
  onLongPress?: () => void;
  onAction: (item: ChatListItem, action: InboxRowAction) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { t, i18n } = useLingui();
  const locale = useDateLocale();
  const { chat } = item;
  const waiting = useSyncExternalStore(mobileLogoAvatarActivity.subscribe, () =>
    item.kind === "bot" ? botNeedsAttention(item.chat) : false,
  );
  const working = item.kind === "bot" && isRunWorking(item.chat.status);
  const muted = item.kind === "bot" && item.chat.notifyOnFinish === false;
  const preview = waiting
    ? t`Needs your answer`
    : previewSnippet(chat.preview, 120) ||
      (item.kind === "group"
        ? item.chat.members.map((member) => member.name).join(", ")
        : t`No messages yet`);
  const movedAt = lastMessageTime(chat);
  const time = movedAt ? formatThreadTime(movedAt, new Date(day), locale) : "";
  const actions = inboxRowActionList({
    unread: chat.unread,
    pinned: chat.pinned,
    notifyOnFinish: item.kind === "bot" ? item.chat.notifyOnFinish : undefined,
  });
  // Spelled out because an explicit label replaces the one built from the row's children.
  const label = [
    chat.name,
    chat.unread ? t`unread` : null,
    working ? t`Working…` : null,
    chat.pinned ? t`pinned` : null,
    muted ? t`muted` : null,
    time,
    preview,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <DragSafePressable
      testID={`chat-${chat.name}`}
      accessibilityRole="button"
      accessibilityLabel={label}
      // Screen readers reach the swipe actions through the row.
      accessibilityActions={actions.map((action) => ({
        name: action,
        label: i18n._(INBOX_ROW_ACTIONS[action].label),
      }))}
      onAccessibilityAction={(event) => {
        const action = actions.find((name) => name === event.nativeEvent.actionName);
        if (action) onAction(item, action);
      }}
      android_ripple={androidRipple()}
      onPress={() => onPress(item)}
      onLongPress={onLongPress}
      style={({ pressed }) => [styles.row, pressed && Platform.OS !== "android" && styles.pressed]}
    >
      <View style={styles.dotColumn}>
        {chat.unread ? <View accessibilityElementsHidden style={styles.dot} /> : null}
      </View>
      <AvatarSlot id={chat.id}>
        <ChatAvatar item={item} size={AVATAR_SIZE} />
      </AvatarSlot>
      <View style={styles.body}>
        <View style={styles.top}>
          <Text style={styles.name} numberOfLines={1}>
            {chat.name}
          </Text>
          {chat.pinned ? (
            <NativeSymbol ios="pin.fill" android="pin" size={12} color={native.tertiaryLabel} />
          ) : null}
          {muted ? (
            <NativeSymbol
              ios="bell.slash.fill"
              android="notifications-off"
              size={12}
              color={native.tertiaryLabel}
            />
          ) : null}
          <View style={styles.spacer} />
          {time ? <Text style={styles.time}>{time}</Text> : null}
        </View>
        <Text style={[styles.preview, waiting && styles.waiting]} numberOfLines={2}>
          {preview}
        </Text>
      </View>
    </DragSafePressable>
  );
});

function AvatarSlot({ id, children }: { id: string; children: ReactNode }) {
  return <AvatarRow id={id}>{children}</AvatarRow>;
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 76,
      paddingStart: 6,
      paddingEnd: 16,
      paddingVertical: 10,
    },
    pressed: { backgroundColor: native.fillPressed },
    dotColumn: { width: 18, alignItems: "center" },
    dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: tokens.unread },
    body: { flex: 1, minWidth: 0, gap: 2, marginStart: 10 },
    top: { flexDirection: "row", alignItems: "center", gap: 5 },
    name: {
      flexShrink: 1,
      color: native.label,
      fontSize: 17,
      fontWeight: "600",
      writingDirection: "auto",
    },
    spacer: { flex: 1 },
    time: { color: native.secondaryLabel, ...typeScale.caption },
    preview: { color: native.secondaryLabel, ...typeScale.secondary, writingDirection: "auto" },
    waiting: { color: native.label, fontWeight: "600" },
  });
}
