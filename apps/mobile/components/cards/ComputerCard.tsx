import { ChatMarkdown } from "@lares/chat-ui/native";
import type { ComputerReleaseReason, MessageBlock } from "@lares/contracts";
import {
  plainTextFromMarkdown,
  TAKEOVER_COMPUTER_DONE_STATE,
  TAKEOVER_COMPUTER_PENDING_STATE,
  TAKEOVER_COMPUTER_SKIPPED_STATE,
} from "@lares/core";
import { typeScale } from "@lares/ui-tokens";
import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import type { ViewProps } from "react-native";
import { Alert, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { errorText } from "../../lib/api/user-error";
import { threadCardWidth } from "../../lib/messages/message-presentation";
import { native, useMobileTokens, useResolvedAppearance } from "../../lib/native/native";
import { useSave } from "../../lib/query/query";
import { useThreadReadOnly } from "../../lib/thread/thread-read-only";
import { NativeActionButton } from "../native/native-action-button";
import { NativeSymbol } from "../native/native-symbol";

const styles = StyleSheet.create({
  card: { borderRadius: 18, paddingHorizontal: 16, paddingVertical: 14 },
  header: { alignItems: "center", flexDirection: "row", gap: 8 },
  icon: { alignItems: "center", borderRadius: 7, height: 28, justifyContent: "center", width: 28 },
  title: { flexShrink: 0, ...typeScale.cardTitle },
  summary: { flex: 1, ...typeScale.caption },
  heading: { marginTop: 12, ...typeScale.cardTitle },
  body: { marginTop: 2 },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "flex-end",
    marginTop: 12,
  },
});

type ComputerBlock = Extract<MessageBlock, { kind: "computer" }>;

/**
 * A bot's request to use its computer. While it waits it shows the answers;
 * once settled it folds to one line that opens to show what was asked.
 */
export function ComputerCard({
  block,
  botId,
  runId,
  accessibilityActions,
  onAccessibilityAction,
}: {
  block: ComputerBlock;
  botId?: string;
  runId?: string;
  accessibilityActions?: ViewProps["accessibilityActions"];
  onAccessibilityAction?: ViewProps["onAccessibilityAction"];
}) {
  const { t } = useLingui();
  const readOnly = useThreadReadOnly();
  const tokens = useMobileTokens();
  const colorScheme = useResolvedAppearance();
  const { width: windowWidth } = useWindowDimensions();
  const pending = block.state === TAKEOVER_COMPUTER_PENDING_STATE;
  const [expanded, setExpanded] = useState(false);
  const label =
    block.state === TAKEOVER_COMPUTER_PENDING_STATE
      ? t`Needs you`
      : block.state === TAKEOVER_COMPUTER_SKIPPED_STATE
        ? t`Skipped`
        : block.state === TAKEOVER_COMPUTER_DONE_STATE
          ? t`Done`
          : block.state;
  const open = pending || expanded;

  // An answer that went through stays busy until the card settles, so it cannot be sent twice.
  const releaseSave = useSave({
    save: (input: { botId: string; runId?: string; reason: ComputerReleaseReason }, send) =>
      send("computer/release", input),
    onFailed: (error) => Alert.alert(t`Could not continue`, errorText(error)),
    closesScreen: true,
  });
  const releasing = releaseSave.pending;
  function release(reason: ComputerReleaseReason) {
    if (botId) releaseSave.run({ botId, runId, reason });
  }

  const header = (
    <View style={styles.header}>
      <View style={[styles.icon, { backgroundColor: native.fill }]}>
        <NativeSymbol
          ios="laptopcomputer"
          android="laptop-outline"
          size={16}
          color={tokens.mutedForeground}
        />
      </View>
      <Text
        accessibilityActions={accessibilityActions}
        onAccessibilityAction={onAccessibilityAction}
        style={[styles.title, { color: tokens.foreground }]}
      >
        {t`Computer`}
      </Text>
      {open ? null : (
        <Text numberOfLines={1} style={[styles.summary, { color: tokens.mutedForeground }]}>
          {label} · {plainTextFromMarkdown(block.text)}
        </Text>
      )}
    </View>
  );

  return (
    <View
      testID="computer-card"
      style={[styles.card, { width: threadCardWidth(windowWidth), backgroundColor: native.fill }]}
    >
      {pending ? (
        header
      ) : (
        <Pressable
          testID="computer-card-toggle"
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((value) => !value)}
        >
          {header}
        </Pressable>
      )}
      {open ? (
        <>
          <Text style={[styles.heading, { color: tokens.foreground }]}>{label}</Text>
          {block.text ? (
            <View style={styles.body}>
              <ChatMarkdown palette={tokens} colorScheme={colorScheme}>
                {block.text}
              </ChatMarkdown>
            </View>
          ) : null}
          {pending && !readOnly && botId && runId ? (
            <View style={styles.actions}>
              <NativeActionButton
                label={t`Skip`}
                prominence="secondary"
                size="compact"
                busy={releasing}
                onPress={() => release("skipped")}
              />
              <NativeActionButton
                label={t`I’m done`}
                prominence="secondary"
                size="compact"
                busy={releasing}
                onPress={() => release("done")}
              />
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}
