// What is said in a video, with the time each part starts, transcribed on this computer: by the
// built-in model or a speech server the install names, never an outside service.
import type { AdapterContext } from "@lares/adapter-kit";
import { speechChunks } from "../../providers/voice/local-speech/local-speech-voice.js";
import {
  decodeSpeechAudio,
  SPEECH_SAMPLE_RATE,
} from "../../providers/voice/local-speech/speech-audio.js";
import {
  localTranscriptionAvailable,
  localTranscriptionVoice,
} from "../../voice/local-transcription.js";

export interface SpokenPart {
  seconds: number;
  text: string;
}
/** Transcribes a WAV. Undefined where this install has no transcriber of its own. */
export type TranscribeWav = (wav: Uint8Array, context: AdapterContext) => Promise<string>;

export function localVideoTranscriber(): TranscribeWav | undefined {
  if (!localTranscriptionAvailable()) return undefined;
  const provider = localTranscriptionVoice.create({});
  if (!provider.transcribe) return undefined;
  return async (audio, context) =>
    (
      await provider.transcribe!(
        { audio, mimeType: "audio/wav", apiKey: "", signal: context.signal },
        context,
      )
    ).text;
}

/** Quieter than this from end to end is silence, not speech worth a model run. */
const SILENCE_PEAK = 0.01;

export async function videoWords(
  bytes: Uint8Array,
  transcribe: TranscribeWav,
  context: AdapterContext,
): Promise<SpokenPart[]> {
  const samples = await decodeSpeechAudio(bytes, context.signal);
  const parts: SpokenPart[] = [];
  let start = 0;
  for (const chunk of speechChunks(samples)) {
    const seconds = start / SPEECH_SAMPLE_RATE;
    start += chunk.length;
    if (chunk.every((sample) => Math.abs(sample) < SILENCE_PEAK)) continue;
    context.signal.throwIfAborted();
    const text = (await transcribe(wavOf(chunk), context)).trim();
    if (text) parts.push({ seconds, text });
  }
  return parts;
}

/** Mono 16 kHz samples as a 16-bit PCM WAV, the form every transcriber reads. */
function wavOf(samples: Float32Array): Uint8Array {
  const data = Buffer.alloc(44 + samples.length * 2);
  data.write("RIFF", 0);
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(SPEECH_SAMPLE_RATE, 24);
  data.writeUInt32LE(SPEECH_SAMPLE_RATE * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(samples.length * 2, 40);
  for (const [index, sample] of samples.entries()) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 32_767), 44 + index * 2);
  }
  return data;
}
