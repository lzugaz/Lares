import { useSyncExternalStore } from "react";

/** The step the first-run tour is on, or null while it is not running. */
let step: number | null = null;
const listeners = new Set<() => void>();

export function setTourStep(next: number | null) {
  if (next === step) return;
  step = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTourStep() {
  return useSyncExternalStore(subscribe, () => step);
}
