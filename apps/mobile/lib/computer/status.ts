/** How the app is reaching a paired computer, in words. */
import { computerRoomId } from "@lares/contracts";
import type { ComputerConnectionState } from "@lares/relay-protocol";
import { t } from "@lingui/core/macro";
import { useSyncExternalStore } from "react";
import { displaySavedServer } from "../api/endpoint";

const states = new Map<string, ComputerConnectionState>();
const listeners = new Set<() => void>();

export function setComputerState(origin: string, state: ComputerConnectionState) {
  // Between two requests there is nothing new to say; the last answer stands.
  if (state === "idle") return;
  states.set(origin, state);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The server's name in settings, or for a paired computer how it is reached right now. */
export function useServerLabel(apiBase: string): string {
  const state = useSyncExternalStore(subscribe, () => states.get(apiBase) ?? "idle");
  if (!computerRoomId(apiBase)) return displaySavedServer(apiBase);
  if (state === "direct") return t`Connected directly`;
  if (state === "relay") return t`Connected through Lares`;
  if (state === "computer-offline") return t`Computer asleep or offline`;
  if (state === "relay-unavailable") return t`Relay unavailable`;
  return displaySavedServer(apiBase);
}
