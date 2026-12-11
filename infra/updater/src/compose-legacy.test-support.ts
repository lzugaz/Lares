/**
 * Compose text without its fallbacks to the names from before the rename, so a test reads the
 * defaults each setting declares: `${LARES_X:-${RAKAZO_X:-fallback}}` becomes `${LARES_X:-fallback}`.
 * compat-shim(after v0.23.0)
 */
export function withoutLegacyNames(text: string): string {
  return text.replace(/\$\{RAKAZO_[A-Z0-9_]+:-((?:[^{}]|\$?\{[^{}]*\})*)\}/g, "$1");
}
