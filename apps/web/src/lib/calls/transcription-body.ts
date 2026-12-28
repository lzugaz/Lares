import { MAX_TRANSCRIPTION_RESPONSE_BYTES, readJsonObjectWithin } from "@lares/core";
import { bestEffort } from "@lares/logging/best-effort";
import { t } from "@lingui/core/macro";

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** What the server's own transcriber reads with no converter: mono 16 kHz PCM. */
const UPLOAD_SAMPLE_RATE = 16_000;
/** Longer recordings go as they were made, to stay under the upload limit. */
const MAX_WAV_SECONDS = 4 * 60;

/** A recording as it is uploaded: WAV where this browser can read it back, else unchanged. */
export async function transcriptionUpload(blob: Blob) {
  const wav = await bestEffort("convert a recording to WAV", toWav(blob));
  const body = wav ?? blob;
  return { audioBase64: await blobToBase64(body), mimeType: body.type };
}

async function toWav(blob: Blob): Promise<Blob | null> {
  if (typeof OfflineAudioContext !== "function") return null;
  const context = new OfflineAudioContext(1, 1, UPLOAD_SAMPLE_RATE);
  const audio = await context.decodeAudioData(await blob.arrayBuffer());
  if (audio.duration > MAX_WAV_SECONDS) return null;
  const channels = Array.from({ length: audio.numberOfChannels }, (_, index) =>
    audio.getChannelData(index),
  );
  const view = new DataView(new ArrayBuffer(44 + audio.length * 2));
  const text = (at: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(at + index, value.charCodeAt(index));
    }
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + audio.length * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, audio.length * 2, true);
  for (let frame = 0; frame < audio.length; frame += 1) {
    let sum = 0;
    for (const channel of channels) sum += channel[frame] ?? 0;
    const sample = Math.max(-1, Math.min(1, sum / channels.length));
    view.setInt16(44 + frame * 2, Math.round(sample * 32_767), true);
  }
  return new Blob([view.buffer], { type: "audio/wav" });
}

export function readTranscriptionBody(response: Response, signal: AbortSignal) {
  return readJsonObjectWithin<{ text?: string; error?: string; code?: string }>(response, {
    maxBytes: MAX_TRANSCRIPTION_RESPONSE_BYTES,
    tooLargeMessage: t`Transcription response is too large.`,
    signal,
  });
}
