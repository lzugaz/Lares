/** The call under way, as the screens read it. */
import { useSyncExternalStore } from "react";
import type { CallState } from "./call-state.js";

export let state: CallState | null = null;
const watchers = new Set<() => void>();

export function subscribe(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
}

export function getSnapshot(): CallState | null {
  return state;
}

/** When this device's call connected, while it is the given one. */
export function useCallConnectedAt(forCallId: string): number | null {
  const select = () => (state?.callId === forCallId ? state.connectedAt : null);
  return useSyncExternalStore(subscribe, select, select);
}

export function useCallSession(): CallState | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Starts or ends the call every screen shows. */
export function replaceState(next: CallState | null) {
  state = next;
  for (const watcher of [...watchers]) watcher();
}

export function set(patch: Partial<CallState>) {
  if (state) replaceState({ ...state, ...patch });
}
