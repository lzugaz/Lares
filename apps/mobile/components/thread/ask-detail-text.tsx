import type { MessageBlock } from "@lares/contracts";
import { isLongAskDetail } from "@lares/core";
import { fontWeight, typeScale } from "@lares/ui-tokens";
import { Trans } from "@lingui/react/macro";
import { useState } from "react";
import type { TextProps } from "react-native";
import { Pressable, Text } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";

/** A card's command or note. A long command starts as a few lines; all of it is one tap away. */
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
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          hitSlop={8}
          onPress={() => setExpanded((value) => !value)}
        >
          <Text
            style={{
              color: tokens.foreground,
              marginTop: 8,
              ...typeScale.secondary,
              fontWeight: fontWeight.medium,
            }}
          >
            {expanded ? <Trans>Show less</Trans> : <Trans>Show all</Trans>}
          </Text>
        </Pressable>
      ) : null}
    </>
  );
}
