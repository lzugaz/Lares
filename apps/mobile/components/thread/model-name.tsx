import type { MessageBlock, MessageModel, ModelSwitch } from "@lares/contracts";
import { modelDisplayName } from "@lares/core";
import { localizeModelEntry } from "@lares/i18n/model-provider";
import { modelPickLabel, modelSwitchLabel } from "@lares/i18n/model-switch";
import { typeScale } from "@lares/ui-tokens";
import type { ComponentType } from "react";
import { useState } from "react";
import { Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { rpcQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";

/** Friendly model names from the catalog, read only where a name is shown. */
export function useModelName(enabled = true) {
  const catalog = useScreenQuery(rpcQuery("models/list"), {
    enabled,
    onForeground: false,
    onFocus: false,
  }).data;
  const entries = catalog?.map(localizeModelEntry);
  return (model: MessageModel) => modelDisplayName(entries, model);
}

function ModelLabel({ model }: { model: MessageModel }) {
  const name = useModelName();
  // Tapping the name says why "Best for the job" used this model.
  const [explained, setExplained] = useState(false);
  return (
    <Text
      style={{ color: mobileTokens().mutedForeground, ...typeScale.caption }}
      onPress={model.pick ? () => setExplained((shown) => !shown) : undefined}
      accessibilityHint={model.pick ? modelPickLabel(model.pick) : undefined}
    >
      {name(model)}
      {explained && model.pick ? `\n${modelPickLabel(model.pick)}` : null}
    </Text>
  );
}

function ModelSwitchLine({ change }: { change: ModelSwitch }) {
  const name = useModelName();
  return (
    <Text
      style={{
        color: mobileTokens().mutedForeground,
        textAlign: "center",
        width: "100%",
        ...typeScale.footnote,
      }}
    >
      {modelSwitchLabel(change, name)}
    </Text>
  );
}

type BubbleMessage = { role: string; model?: MessageModel; blocks: readonly MessageBlock[] };

/** A bubble with the model that wrote it, or the line saying the bot changed model. */
export function withMessageModel<Props extends { message: BubbleMessage }>(
  Bubble: ComponentType<Props>,
) {
  return function MessageWithModel(props: Props) {
    const { role, model, blocks } = props.message;
    const [only] = blocks;
    if (blocks.length === 1 && only?.kind === "meta" && only.modelSwitch) {
      return <ModelSwitchLine change={only.modelSwitch} />;
    }
    const hasReplyText = blocks.some((block) => block.kind === "text" || block.kind === "progress");
    if (role !== "bot" || !model || !hasReplyText) return <Bubble {...props} />;
    return (
      <View style={{ gap: 4 }}>
        <Bubble {...props} />
        <ModelLabel model={model} />
      </View>
    );
  };
}
