import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

export const SPEECH_SAMPLE_RATE = 16_000;
const DECODE_TIMEOUT_MS = 60_000;
const run = promisify(execFile);

/** 16-bit PCM WAV at any rate and channel count as mono 16 kHz samples; null for anything else. */
export function readWav(bytes: Uint8Array): Float32Array | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
  let channels = 0;
  let rate = 0;
  for (let at = 12; at + 8 <= bytes.byteLength; ) {
    const size = view.getUint32(at + 4, true);
    if (tag(at) === "fmt ") {
      if (view.getUint16(at + 8, true) !== 1 || view.getUint16(at + 22, true) !== 16) return null;
      channels = view.getUint16(at + 10, true);
      rate = view.getUint32(at + 12, true);
    } else if (tag(at) === "data" && channels > 0 && rate > 0) {
      const length = Math.min(size, bytes.byteLength - at - 8);
      const frames = Math.floor(length / (2 * channels));
      const mono = new Float32Array(frames);
      for (let frame = 0; frame < frames; frame += 1) {
        let sum = 0;
        for (let channel = 0; channel < channels; channel += 1) {
          sum += view.getInt16(at + 8 + (frame * channels + channel) * 2, true);
        }
        mono[frame] = sum / channels / 32_768;
      }
      return resample(mono, rate);
    }
    at += 8 + size + (size % 2);
  }
  return null;
}

function resample(samples: Float32Array, rate: number): Float32Array {
  if (rate === SPEECH_SAMPLE_RATE) return samples;
  const step = rate / SPEECH_SAMPLE_RATE;
  const out = new Float32Array(Math.floor(samples.length / step));
  for (let index = 0; index < out.length; index += 1) {
    const at = index * step;
    const low = Math.floor(at);
    const next = samples[Math.min(low + 1, samples.length - 1)] ?? 0;
    out[index] = (samples[low] ?? 0) + (next - (samples[low] ?? 0)) * (at - low);
  }
  return out;
}

function isOggOpus(bytes: Uint8Array): boolean {
  const head = Buffer.from(bytes.subarray(0, 64)).toString("latin1");
  return head.startsWith("OggS") && head.includes("OpusHead");
}

async function readOggOpus(bytes: Uint8Array): Promise<Float32Array> {
  const { OggOpusDecoder } = await import("ogg-opus-decoder");
  const decoder = new OggOpusDecoder({ forceStereo: false });
  try {
    await decoder.ready;
    const { channelData, sampleRate } = await decoder.decodeFile(bytes);
    const mono = new Float32Array(channelData[0]?.length ?? 0);
    for (const channel of channelData) {
      for (let at = 0; at < mono.length; at += 1) {
        mono[at] = (mono[at] ?? 0) + (channel[at] ?? 0) / channelData.length;
      }
    }
    return resample(mono, sampleRate);
  } finally {
    decoder.free();
  }
}

/**
 * Any recording as mono 16 kHz samples. The app sends WAV; voice notes and phones send
 * compressed audio, which ffmpeg reads where it is installed (the server image) and macOS's own
 * afconvert reads on a Mac.
 */
export async function decodeSpeechAudio(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<Float32Array> {
  const wav = readWav(bytes);
  if (wav) return wav;
  // Voice notes, read here so they need no converter on any computer.
  if (isOggOpus(bytes)) return readOggOpus(bytes);
  const dir = await mkdtemp(path.join(tmpdir(), "lares-speech-"));
  try {
    const source = path.join(dir, "recording");
    const target = path.join(dir, "recording.wav");
    await writeFile(source, bytes, { mode: 0o600 });
    const options = { signal, timeout: DECODE_TIMEOUT_MS };
    try {
      // Only files and pipes: a playlist inside a recording must not reach the network.
      await run(
        "ffmpeg",
        ["-nostdin", "-protocol_whitelist", "file", "-i", source]
          .concat(["-vn", "-ac", "1", "-ar", String(SPEECH_SAMPLE_RATE)])
          .concat(["-c:a", "pcm_s16le", target]),
        options,
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" || process.platform !== "darwin") {
        throw error;
      }
      await run("/usr/bin/afconvert", ["-f", "WAVE", "-d", "LEI16@16000", source, target], options);
    }
    const decoded = readWav(await readFile(target));
    if (!decoded) throw new Error("That recording could not be read.");
    return decoded;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
