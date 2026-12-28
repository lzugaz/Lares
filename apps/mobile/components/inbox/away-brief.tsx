import type { AwayBrief as Brief, WaitingEntry } from "@lares/contracts";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { mobileTokens } from "../../lib/appearance/appearance";
import { awayTarget, useAwayBrief } from "../../lib/inbox/away";
import { BotAvatar } from "../bots/bot-avatar";
import { GlassIconButton } from "../native/glass-icon-button";

/** "While you were away", over the chat list. */
export function AwayBrief() {
  const router = useRouter();
  const { brief, close } = useAwayBrief();
  if (!brief) return null;
  return (
    <AwayBriefCard
      brief={brief}
      onClose={close}
      onOpen={(entry) => {
        close();
        router.push(awayTarget(entry));
      }}
    />
  );
}

function AwayBriefCard({
  brief,
  onOpen,
  onClose,
}: {
  brief: Brief;
  onOpen: (entry: Brief["done"][number]) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const tokens = mobileTokens();
  const insets = useSafeAreaInsets();
  const { assistant, needs, failed, done, more } = brief;
  const need = ({ need, detail }: WaitingEntry) => {
    switch (need) {
      case "approval":
        return t`Needs your approval`;
      case "answer":
        return detail || t`Has a question`;
      case "signin":
        return t`Needs you to sign in`;
      case "takeover":
        return t`Needs you to take over`;
      case "connect":
        return detail ? t`Connect ${detail}` : t`Needs a connection`;
      case "reply":
        return t`Waiting for your reply`;
      case "failure":
        return detail;
    }
  };
  const parts = [
    {
      key: "needs",
      title: t`Needs your OK`,
      more: more.needs,
      lines: needs.map((entry) => ({ entry, text: need(entry) })),
    },
    {
      key: "failed",
      title: t`Failed`,
      more: more.failed,
      lines: failed.map((entry) => ({ entry, text: entry.detail })),
    },
    {
      key: "done",
      title: t`Done`,
      more: more.done,
      lines: done.map((entry) => ({ entry, text: entry.detail })),
    },
  ];
  return (
    <View
      testID="away-brief"
      style={[
        styles.card,
        {
          bottom: insets.bottom + 72,
          backgroundColor: tokens.popover,
          borderColor: tokens.border,
          shadowColor: tokens.foreground,
        },
      ]}
    >
      <View style={styles.header}>
        {assistant ? (
          <BotAvatar
            identity={assistant.botId}
            color={assistant.color}
            avatarSet={assistant.avatarSet}
            size={24}
          />
        ) : null}
        <Text accessibilityRole="header" style={[styles.title, { color: tokens.foreground }]}>
          <Trans>While you were away</Trans>
        </Text>
        <GlassIconButton
          accessibilityLabel={t`Dismiss`}
          ios="xmark"
          android="close"
          size={30}
          iconSize={13}
          onPress={onClose}
        />
      </View>
      <ScrollView>
        {parts.map((part) =>
          part.lines.length ? (
            <View key={part.key}>
              <Text style={[styles.label, { color: tokens.mutedForeground }]}>{part.title}</Text>
              {part.lines.map(({ entry, text }) => (
                <Pressable
                  key={entry.id}
                  accessibilityRole="button"
                  onPress={() => onOpen(entry)}
                  style={styles.line}
                >
                  <Text numberOfLines={1} style={[styles.text, { color: tokens.mutedForeground }]}>
                    <Text style={[styles.name, { color: tokens.foreground }]}>{entry.botName}</Text>
                    {"  "}
                    {text}
                  </Text>
                </Pressable>
              ))}
              {part.more ? (
                <Text style={[styles.label, { color: tokens.mutedForeground }]}>
                  <Trans>and {part.more} more</Trans>
                </Text>
              ) : null}
            </View>
          ) : null,
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: "absolute",
    start: 12,
    end: 12,
    maxHeight: "60%",
    maxWidth: 420,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    paddingBottom: 8,
    elevation: 6,
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
  },
  header: { flexDirection: "row", alignItems: "center", gap: 8, padding: 12, paddingBottom: 4 },
  title: { flex: 1, fontSize: 16, fontWeight: "600" },
  label: { fontSize: 13, paddingHorizontal: 14, paddingTop: 8, paddingBottom: 2 },
  line: { minHeight: 40, justifyContent: "center", paddingHorizontal: 14 },
  text: { fontSize: 15 },
  name: { fontWeight: "600" },
});
