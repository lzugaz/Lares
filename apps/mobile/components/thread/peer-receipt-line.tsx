import type { BotAvatarSet } from "@lares/contracts";
import { splitPeerLabel } from "@lares/core";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { PressableProps } from "react-native";
import { Pressable, StyleSheet, Text } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { useThemedStyles } from "../../lib/native/native";
import { BotAvatar } from "../bots/bot-avatar";

export function PeerReceiptLine({
  peerBotId,
  peerBotName,
  color,
  avatarSet,
  count,
  direction,
  asks,
  onPress,
  actionProps,
}: {
  peerBotId: string;
  peerBotName: string;
  color: string;
  avatarSet?: BotAvatarSet;
  count: number;
  direction: "sent" | "received";
  /** The message asked for something back. */
  asks?: boolean;
  onPress?: () => void;
  actionProps: Pick<
    PressableProps,
    "onLongPress" | "accessibilityActions" | "onAccessibilityAction"
  >;
}) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const peer = peerBotName;
  const label =
    count > 1
      ? t`${plural(count, { one: `# message with ${peer}`, other: `# messages with ${peer}` })}`
      : direction === "sent"
        ? asks
          ? t`Asked ${peer} for help`
          : t`Messaged ${peer}`
        : asks
          ? t`${peer} asked for help`
          : t`Message from ${peer}`;
  const parts = splitPeerLabel(label, peerBotName);
  return (
    <Pressable
      {...actionProps}
      testID="peer-receipt-line"
      accessible
      accessibilityRole={onPress ? "button" : undefined}
      disabled={!onPress}
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={{ top: 6, bottom: 6 }}
      style={({ pressed }) => [styles.line, { opacity: pressed ? 0.6 : 1 }]}
    >
      {parts.before ? <Text style={styles.label}>{parts.before}</Text> : null}
      <BotAvatar avatarSet={avatarSet} color={color} identity={peerBotId} size={16} />
      {parts.name ? (
        <Text numberOfLines={1} style={[styles.label, styles.name]}>
          {parts.name}
        </Text>
      ) : null}
      {parts.after ? <Text style={styles.label}>{parts.after}</Text> : null}
    </Pressable>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    line: {
      width: "100%",
      paddingVertical: 4,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
    },
    label: { color: tokens.mutedForeground, fontSize: 13 },
    name: { fontWeight: "500", flexShrink: 1 },
  });
}
