import type { MessageBlock } from "@lares/contracts";
import { typeScale } from "@lares/ui-tokens";
import { useLingui } from "@lingui/react/macro";
import type { TextProps } from "react-native";
import { Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { plainAskTitle } from "../../lib/cards/ask-title";

/** An ask card's title. */
export function AskTitle({
  block,
  muted,
  textProps,
}: {
  block: Extract<MessageBlock, { kind: "ask" }>;
  muted: boolean;
  textProps: TextProps;
}) {
  const { t } = useLingui();
  const tokens = mobileTokens();
  return (
    <View style={{ flexDirection: "row" }}>
      <Text
        {...textProps}
        style={{
          flex: 1,
          color: muted ? tokens.mutedForeground : tokens.foreground,
          ...typeScale.cardTitle,
        }}
      >
        {block.instructionUpdate ? t`Update instructions?` : plainAskTitle(block.text ?? "")}
      </Text>
    </View>
  );
}
