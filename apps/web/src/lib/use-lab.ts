import type { LabFeature, WorkspaceAppDescriptor } from "@lares/contracts";
import { enabledWorkspaceApps } from "@lares/contracts";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { capabilitiesLoaded, getLabs, loadCapabilities, subscribeLabs } from "./bootstrap";

const EMPTY_LABS: readonly LabFeature[] = [];

/** Whether the account has a Labs feature on, following a Labs save made while the screen is open. */
export function useLab(feature: LabFeature) {
  return useSyncExternalStore(
    subscribeLabs,
    () => getLabs().includes(feature),
    () => false,
  );
}

/** Enabled workspace apps in their fixed order, following Labs changes while the screen is open. */
export function useWorkspaceApps(): readonly WorkspaceAppDescriptor[] {
  const key = useSyncExternalStore(
    subscribeLabs,
    () => getLabs().join(","),
    () => "",
  );
  return useMemo(
    () => enabledWorkspaceApps(key ? (key.split(",") as LabFeature[]) : EMPTY_LABS),
    [key],
  );
}

/** Whether the account's Labs list is here yet, asking for it if not. */
export function useCapabilitiesLoaded() {
  const loaded = useSyncExternalStore(subscribeLabs, capabilitiesLoaded, () => false);
  useEffect(() => {
    if (!loaded) loadCapabilities();
  }, [loaded]);
  return loaded;
}
