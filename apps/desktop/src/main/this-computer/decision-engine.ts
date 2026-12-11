// The local decision engine (Laya) is optional. When one already answers on this computer's
// standard port, such as the one Compose runs with COMPOSE_PROFILES=decision, the stack is told
// where it is; nothing is started or downloaded here.
import type { Fetch } from "./mac-runtime.js";

const DECISION_ENGINE_URL = "http://127.0.0.1:8123";
const PROBE_TIMEOUT_MS = 1_500;

/** The setting that points the server at a decision engine, unless `.env` already names one. */
export async function detectedDecisionEnv(
  fetch: Fetch,
  stackEnv: Map<string, string>,
): Promise<Record<string, string>> {
  if (stackEnv.get("RAKAZO_DECISION_URL")) return {};
  try {
    const response = await fetch(`${DECISION_ENGINE_URL}/health`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return response.ok ? { RAKAZO_DECISION_URL: DECISION_ENGINE_URL } : {};
  } catch {
    return {};
  }
}
