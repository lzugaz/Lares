import type { FastDecisionProvider } from "@rakazo/adapter-kit";
import { deadlineSignal } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import { loopbackOnHost } from "../../../models/endpoints/openai-compatible-url.js";

const DEFAULT_TIMEOUT_MS = 3_000;

/** Parsed `RAKAZO_DECISION_URL`: an http(s) address with no credentials, path or query. */
export function decisionEngineUrl(env: NodeJS.ProcessEnv = process.env): URL | undefined {
  const url = URL.parse(env.RAKAZO_DECISION_URL?.trim() ?? "");
  if (
    !url ||
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return undefined;
  return loopbackOnHost(url);
}

/**
 * The local decision engine, or undefined while none is configured. Loaded on first use so a
 * deployment without one never reads the adapter.
 */
export async function createLayaDecisionProvider(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl?: typeof fetch,
): Promise<FastDecisionProvider | undefined> {
  const baseUrl = decisionEngineUrl(env);
  if (!baseUrl) return undefined;
  const { LayaDecisionProvider } = await import("./laya-decisions.js");
  return new LayaDecisionProvider({
    baseUrl,
    apiKey: env.RAKAZO_DECISION_API_KEY?.trim() || undefined,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    fetch: fetchImpl,
  });
}

/** True when the configured decision engine answers its health check. */
export async function decisionEngineReachable(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const baseUrl = decisionEngineUrl(env);
  if (!baseUrl) return false;
  try {
    const response = await fetchImpl(new URL("/health", baseUrl), {
      redirect: "error",
      signal: deadlineSignal(1_500),
    });
    await bestEffort("close a decision engine health body", response.body?.cancel());
    return response.ok;
  } catch {
    return false;
  }
}
