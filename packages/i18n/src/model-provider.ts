import type { ModelCatalogEntry, ModelCredential } from "@lares/contracts";
import { BEST_MODEL, organizationModelProviders, providerDisplayName } from "@lares/contracts";
import { connectedModelChoices, popularModelProvidersFirst } from "@lares/core";
import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";

export function localizeModelEntry<
  T extends Pick<ModelCatalogEntry, "provider" | "subscriptionName" | "subscriptionNameId">,
>(entry: T): T {
  return entry.subscriptionName
    ? {
        ...entry,
        subscriptionName: /* lingui-extract-ignore */ i18n._({
          id: entry.subscriptionNameId ?? entry.subscriptionName,
          message: entry.subscriptionName,
        }),
      }
    : entry;
}

/** The providers an organization admin can add a shared model for, popular ones first. */
export function organizationProviderChoices(catalog: readonly ModelCatalogEntry[]) {
  return organizationModelProviders(
    popularModelProvidersFirst(
      [
        ...new Map(
          catalog.filter((entry) => entry.auth !== "cli").map((entry) => [entry.provider, entry]),
        ).values(),
      ].map((entry) => ({
        id: entry.provider,
        name: providerDisplayName(localizeModelEntry(entry)),
      })),
      (entry) => entry.id,
      (entry) => entry.name,
    ),
  );
}

/**
 * The catalog with "Best for the job" in it, for a model picker: offered once the member's own
 * connections give it something to choose between, and always while it is the saved choice.
 */
export function withBestModel(
  catalog: readonly ModelCatalogEntry[],
  credentials: readonly ModelCredential[],
  chosen: ReadonlyArray<string | null | undefined>,
): ModelCatalogEntry[] {
  const own = credentials.filter((credential) => credential.authKind !== "cli");
  const offered =
    own.length > 0 &&
    new Set(connectedModelChoices(own, catalog).map((choice) => choice.key)).size > 1;
  return offered || chosen.includes(BEST_MODEL.provider)
    ? [
        {
          provider: BEST_MODEL.provider,
          id: BEST_MODEL.modelId,
          label: t`Best for the job`,
          billing: "",
          images: true,
        },
        ...catalog,
      ]
    : [...catalog];
}
