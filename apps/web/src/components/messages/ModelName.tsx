import type { MessageModel, ModelSwitch } from "@lares/contracts";
import { modelDisplayName } from "@lares/core";
import { localizeModelEntry } from "@lares/i18n/model-provider";
import { modelPickLabel, modelSwitchLabel } from "@lares/i18n/model-switch";
import { useQuery } from "@tanstack/react-query";
import { useSpaceQueries } from "../../lib/query/query";

function useModelName() {
  const queries = useSpaceQueries();
  // Every labelled reply reads the catalog; a newly shown one must not fetch it again.
  const catalog = useQuery({
    ...queries.models.list.queryOptions(),
    refetchOnMount: false,
  }).data;
  return (model: MessageModel) => {
    const entry = catalog?.find(
      (item) => item.provider === model.provider && item.id === model.modelId,
    );
    return modelDisplayName(entry ? [localizeModelEntry(entry)] : [], model);
  };
}

export function ModelName({ model }: { model: MessageModel }) {
  const name = useModelName()(model);
  return model.pick ? <span title={modelPickLabel(model.pick)}>{name}</span> : name;
}

export function ModelSwitchLine({ change }: { change: ModelSwitch }) {
  return modelSwitchLabel(change, useModelName());
}
