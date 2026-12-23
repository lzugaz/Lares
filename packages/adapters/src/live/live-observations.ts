import type { HostScreenObservation } from "../computers/screens/host-screen.js";

/** Runs whose last look at a window is kept, so memory stays bounded. */
const KEPT_RUNS = 32;

const seen = new Map<string, Map<string, HostScreenObservation>>();

/**
 * The latest look a Live run took at each app, in this process's memory only, so the judge can
 * see what an action would touch. Never written anywhere; without it the person is asked.
 */
export function rememberLiveObservation(runId: string, observation: HostScreenObservation): void {
  const apps = seen.get(runId) ?? new Map<string, HostScreenObservation>();
  apps.set(observation.app.toLowerCase(), observation);
  seen.delete(runId);
  seen.set(runId, apps);
  for (const oldest of seen.keys()) {
    if (seen.size <= KEPT_RUNS) break;
    seen.delete(oldest);
  }
}

export function lastLiveObservation(runId: string, app: string): HostScreenObservation | undefined {
  return seen.get(runId)?.get(app.toLowerCase());
}
