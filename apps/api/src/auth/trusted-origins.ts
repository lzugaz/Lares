import { buildTrustedOrigins } from "@lares/auth";
import type { AppEnv } from "../env.js";

type OriginEnv = Pick<AppEnv, "webOrigin" | "apiUrl" | "authUrl"> & {
  extraAuthOrigins?: string[];
  nodeEnv?: string;
};

/**
 * Native clients always send the app scheme, including in Expo Go, so no
 * exp:// origin is trusted: it would accept any Expo host as a redirect target.
 * The loopback entries are the Expo web dev server, trusted only outside production.
 */
export function mobileAuthOrigins(nodeEnv: string | undefined) {
  if (nodeEnv === "production") return ["lares://"];
  return [
    "lares://",
    "http://localhost:8081",
    "http://127.0.0.1:8081",
    "http://localhost:19006",
    "http://127.0.0.1:19006",
  ];
}

// compat-shim(after v0.23.0): builds made before the rename send the old app scheme.
const LEGACY_APP_SCHEME_ORIGIN = "rakazo://";

export function isAppSchemeOrigin(origin: string | undefined) {
  return origin === "lares://" || origin === LEGACY_APP_SCHEME_ORIGIN;
}

export function isTrustedOrigin(origin: string, env: OriginEnv) {
  if (!origin) return true;
  if (origin.startsWith("lares://") || origin.startsWith(LEGACY_APP_SCHEME_ORIGIN)) return true;
  return new Set(trustedRequestOrigins(env)).has(origin);
}

export function trustedRequestOrigins(env: OriginEnv) {
  return buildTrustedOrigins({
    origins: [env.webOrigin, env.apiUrl, env.authUrl, ...mobileAuthOrigins(env.nodeEnv)],
    // Exactly as configured, like Better Auth's extraOrigins: no loopback twins.
    extraOrigins: env.extraAuthOrigins,
    requestOrigins: true,
  });
}
