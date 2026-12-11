// The local decision engine (Laya) is optional. When one already answers on this computer's
// standard port, such as the one Compose runs with COMPOSE_PROFILES=decision, the stack is told
// where it is. Otherwise a Mac with enough memory runs it in a VM of its own, like the voice, from
// the image the release publishes; any failure to fetch or start it leaves the app without it.
import type { Fetch } from "./mac-runtime.js";
import type { HelperVm } from "./native-vm.js";

export const LAYA_CONTAINER = "lares-laya";
const LAYA_CONTAINER_PORT = 8000;
/** The VM holds about 3 GB while it answers, so a Mac below this keeps its memory for everything else. */
const DECISION_MIN_MEMORY_BYTES = 16 * 1024 ** 3;

/** The published image for the app's own version, which also names the Dockerfile it was built from. */
export const layaVm = (imageTag: string): HelperVm => ({
  name: "laya",
  container: LAYA_CONTAINER,
  image: `ghcr.io/lzugaz/lares/laya:${imageTag}`,
  containerPort: LAYA_CONTAINER_PORT,
  memory: "3g",
  download: null,
  failure: null,
});

const DECISION_ENGINE_URL = "http://127.0.0.1:8123";
const PROBE_TIMEOUT_MS = 1_500;

/** The setting that points the server at a decision engine, unless `.env` already names one. */
export async function detectedDecisionEnv(
  fetch: Fetch,
  stackEnv: Map<string, string>,
): Promise<Record<string, string>> {
  if (stackEnv.get("LARES_DECISION_URL")) return {};
  try {
    const response = await fetch(`${DECISION_ENGINE_URL}/health`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return response.ok ? { LARES_DECISION_URL: DECISION_ENGINE_URL } : {};
  } catch {
    return {};
  }
}

/** Whether this stack should run its own engine: none named or answering, and memory to spare. */
export function managesDecisionEngine(
  stackEnv: Map<string, string>,
  detected: Record<string, string>,
  totalMemoryBytes: number,
): boolean {
  return (
    !stackEnv.get("LARES_DECISION_URL") &&
    !detected.LARES_DECISION_URL &&
    totalMemoryBytes >= DECISION_MIN_MEMORY_BYTES
  );
}
