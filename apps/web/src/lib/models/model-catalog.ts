import type { ModelCatalogEntry, ModelCredential } from "@lares/contracts";
import type { ConnectedModelChoice } from "@lares/core";
import { connectedModelChoices } from "@lares/core";
import { localizeModelEntry } from "@lares/i18n/model-provider";

export { modelOptionKey, parseModelOptionKey } from "@lares/core";

/** The models the connected credentials can run, as one list for a picker. */
export function connectedModelOptions(
  credentials: ModelCredential[],
  catalog: ModelCatalogEntry[],
): ConnectedModelChoice[] {
  return connectedModelChoices(credentials, catalog.map(localizeModelEntry));
}
