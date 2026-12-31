import type { MessageBlock } from "@lares/contracts";
import { askDetailParts, isLongAskDetail } from "@lares/core";
import { fontWeight, typeScale } from "@lares/ui-tokens";
import { t } from "@lingui/core/macro";
import { useState } from "react";
import type { TextProps } from "react-native";
import { Pressable, Text } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";

/**
 * What a card is about: a note as written, or an approval's everyday reason with the command or
 * tool input one tap away.
 */
export function AskDetailText({
  block,
  detail,
  muted,
  textProps,
}: {
  block: Extract<MessageBlock, { kind: "ask" }>;
  detail: string;
  muted: boolean;
  textProps: TextProps;
}) {
  const [open, setOpen] = useState(false);
  const { reason, technical } = askDetailParts({ detail, reason: block.reason });
  if (!reason) {
    return <DetailText block={block} detail={detail} muted={muted} textProps={textProps} />;
  }
  return (
    <>
      <Text
        {...textProps}
        style={{ color: mobileTokens().foreground, marginTop: 8, ...typeScale.body }}
      >
        {reason}
      </Text>
      {technical ? (
        <DetailToggle
          open={open}
          label={open ? t`Hide details` : t`Show details`}
          onPress={() => setOpen((value) => !value)}
        />
      ) : null}
      {open ? <DetailText block={block} detail={technical} muted={muted} textProps={{}} /> : null}
    </>
  );
}

function DetailToggle({
  open,
  onPress,
  label,
}: {
  open: boolean;
  onPress: () => void;
  label: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      hitSlop={8}
      onPress={onPress}
    >
      <Text
        style={{
          color: mobileTokens().foreground,
          marginTop: 8,
          ...typeScale.secondary,
          fontWeight: fontWeight.medium,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** A long command starts as a few lines; all of it is one tap away. */
function DetailText({
  block,
  detail,
  muted,
  textProps,
}: {
  block: Extract<MessageBlock, { kind: "ask" }>;
  detail: string;
  muted: boolean;
  textProps: TextProps;
}) {
  const [expanded, setExpanded] = useState(false);
  const tokens = mobileTokens();
  // Commands and an approval's tool arguments read as code; a bot's own note under its question
  // reads at the size of the question and its options.
  const code =
    block.detailFormat === "code" || (!block.detailFormat && Boolean(block.approvalEffectId));
  const color =
    block.detailFormat === "text" && !muted ? tokens.foreground : tokens.mutedForeground;
  const long = code && isLongAskDetail(detail);
  return (
    <>
      <Text
        {...textProps}
        numberOfLines={long && !expanded ? 6 : undefined}
        style={{
          color,
          marginTop: block.text ? 8 : 0,
          ...(code ? { ...typeScale.caption, fontFamily: "Menlo" } : typeScale.body),
        }}
      >
        {detail}
      </Text>
      {long ? (
        <DetailToggle
          open={expanded}
          label={expanded ? t`Show less` : t`Show all`}
          onPress={() => setExpanded((value) => !value)}
        />
      ) : null}
    </>
  );
}
