import type { SettingsScope, VoiceCatalogEntry, VoiceStatus } from "@lares/contracts";
import { useLingui } from "@lingui/react/macro";
import { useEffect } from "react";
import { speaker } from "../../lib/calls/tts.js";

/**
 * The sentence voice settings play. The voice that runs on this computer takes a few seconds to
 * render it and costs nothing, so its sample is rendered ahead.
 */
export function useVoiceSample({
  status,
  catalog,
  spaceId,
  scope,
  paused,
}: {
  status: VoiceStatus | null;
  catalog: readonly VoiceCatalogEntry[];
  spaceId: string | null;
  scope: SettingsScope;
  paused: boolean;
}) {
  const { t } = useLingui();
  const text = t`Hi, this is how I'll sound when I read replies out loud.`;
  const key = `${scope}:${status?.provider}:${status?.voiceId}`;
  const rendersAhead =
    !paused &&
    Boolean(status?.ready && catalog.find((entry) => entry.id === status.provider)?.builtin);
  useEffect(() => {
    if (rendersAhead) speaker.prepareSample(text, { sampleKey: key, spaceId, scope });
  }, [rendersAhead, text, key, spaceId, scope]);
  return { text, key };
}
