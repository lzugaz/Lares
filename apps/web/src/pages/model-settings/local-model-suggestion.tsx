import { suggestModel } from "@lares/hardware/suggest";
import { Button } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { X } from "lucide-react";
import {
  dismissedModelSuggestions,
  dismissModelSuggestion,
} from "../../lib/models/dismissed-model-suggestions";
import { toRecommendInput } from "./local-hardware";
import { useLocalModelStatus } from "./local-model-setup";

/**
 * One quiet line under the main model when the catalog has a better local model for this
 * computer: a newer one that fits, or a smaller one when the model in use is too big. Accepting
 * runs the usual download and switch; dismissing hides this pair on this device.
 */
export function LocalModelSuggestion({
  currentModel,
  onAccept,
}: {
  /** The Ollama model name the main model runs on this computer. */
  currentModel: string;
  onAccept: (modelId: string) => void;
}) {
  const { t } = useLingui();
  const status = useLocalModelStatus().data;
  const dismissed = dismissedModelSuggestions.use();
  // Without detected hardware (the server runs in a container) there is nothing to judge by.
  if (!status?.allowed || !status.ollama.reachable || !status.hardware) return null;
  const suggestion = suggestModel(toRecommendInput(status.hardware), currentModel, {
    kvCacheType: status.kvCacheType,
  });
  if (!suggestion || dismissed.includes(suggestion.key)) return null;
  const { current, suggested, kind } = suggestion;
  const label = suggested.model.label;
  const currentLabel = current.label;
  const installed = status.installedModels.includes(suggested.model.id);
  return (
    <div className="mt-3 flex items-center gap-2 text-body-sm text-muted-foreground">
      <p className="min-w-0 flex-1">
        {kind === "newer" ? (
          <Trans>
            {label} is a newer, stronger model that runs well on this computer, so it can replace{" "}
            {currentLabel}.
          </Trans>
        ) : (
          <Trans>
            {currentLabel} is too big for this computer to run comfortably. {label} will respond
            faster.
          </Trans>
        )}
      </p>
      <Button variant="secondary" size="sm" onClick={() => onAccept(suggested.model.id)}>
        {installed ? <Trans>Use {label}</Trans> : <Trans>Download {label}</Trans>}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0"
        aria-label={t`Dismiss suggestion`}
        onClick={() => dismissModelSuggestion(suggestion.key)}
      >
        <X />
      </Button>
    </div>
  );
}
