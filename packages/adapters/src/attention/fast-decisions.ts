import type { FastDecisionProvider } from "@lares/adapter-kit";
import { createLayaDecisionProvider } from "../providers/decision/laya/laya-config.js";

let cached: { key: string; provider: Promise<FastDecisionProvider | undefined> } | undefined;

/**
 * The deployment's fast decision engine, or undefined while none is configured. Built once per
 * configured address.
 */
export function fastDecisions(env: NodeJS.ProcessEnv = process.env) {
  const key = `${env.LARES_DECISION_URL ?? ""}\n${env.LARES_DECISION_API_KEY ?? ""}`;
  if (cached?.key !== key) cached = { key, provider: createLayaDecisionProvider(env) };
  return cached.provider;
}
