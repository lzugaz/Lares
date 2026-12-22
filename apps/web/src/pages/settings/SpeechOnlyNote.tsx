import { Trans } from "@lingui/react/macro";

/** Under a provider that speaks but cannot transcribe, so the install's own transcriber does. */
export function SpeechOnlyNote({ name }: { name: string }) {
  return <Trans>Speaks with {name}. Transcription runs on this computer.</Trans>;
}
