import type { VoiceCatalogEntry, VoiceCredential } from "@rakazo/contracts";

/**
 * The provider picker. A connected provider says so. While a built-in voice (Kokoro) speaks,
 * every other provider reads as something to connect, since none is used until it is.
 */
export function voiceProviderOptions(
  catalog: VoiceCatalogEntry[],
  credentials: Pick<VoiceCredential, "provider">[],
  labels: { connected: (name: string) => string; connect: (name: string) => string },
) {
  const hasBuiltin = catalog.some((entry) => entry.builtin);
  return catalog.map((entry) => ({
    value: entry.id,
    label: credentials.some((cred) => cred.provider === entry.id)
      ? labels.connected(entry.name)
      : hasBuiltin && !entry.builtin
        ? labels.connect(entry.name)
        : entry.name,
  }));
}
