/**
 * How long the built-in speech to text takes, through the provider the API uses, on the real models.
 *
 *   pnpm perf:speech --models=<folder> [--runs=10] [recording.wav ...]
 *
 * The folder is an install's speech models folder; missing models are downloaded into it (about
 * 1 GB), so later runs work offline. Recordings must be WAV; without any, 1, 3 and 10 seconds of
 * noise are timed. Fails when a recording of up to 3 seconds takes longer than the budget.
 */
import { readFile } from "node:fs/promises";
import { availableParallelism, cpus } from "node:os";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { localTranscriber } from "@lares/adapters";

/** Leaves room for the end-of-speech wait and the upload within one second. */
const SHORT_BUDGET_MS = 600;
const RATE = 16_000;

/** Quiet noise as a 16 kHz mono WAV: a model's running time follows the length, not the words. */
function noiseWav(seconds: number): Uint8Array {
  const data = seconds * RATE * 2;
  const wav = Buffer.alloc(44 + data);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + data, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(data, 40);
  let seed = 1;
  for (let at = 44; at < wav.length; at += 2) {
    seed = (seed * 48_271) % 2_147_483_647;
    wav.writeInt16LE((seed % 2000) - 1000, at);
  }
  return wav;
}

const { values, positionals } = parseArgs({
  options: { models: { type: "string" }, runs: { type: "string", default: "10" } },
  allowPositionals: true,
});
const provider = localTranscriber({ LARES_SPEECH_MODELS_DIR: values.models });
if (!provider) throw new Error("Pass --models=<folder>.");

const signal = new AbortController().signal;
const context = { operationId: "perf", traceId: "perf", spaceId: "perf", userId: "perf", signal };
const since = (start: number) => Math.round(performance.now() - start);
const transcribe = async (bytes: Uint8Array, language: string) => {
  const start = performance.now();
  await provider.transcribe({ audio: bytes, mimeType: "audio/wav", apiKey: "", language }, context);
  return since(start);
};

console.log(`${cpus()[0]?.model}, ${availableParallelism()} threads`);
let start = performance.now();
await provider.prepare(signal);
console.log(`start: download if missing, load and warm ${since(start)} ms`);
start = performance.now();
await transcribe(noiseWav(1), "ja");
console.log(`first recording in a language only Whisper has: ${since(start)} ms`);

const recordings = positionals.length
  ? await Promise.all(
      positionals.map(async (file) => ({ name: file, bytes: await readFile(file) })),
    )
  : [1, 3, 10].map((seconds) => ({ name: `${seconds} s`, bytes: noiseWav(seconds) }));
let slow = false;
for (const { name, bytes } of recordings) {
  const seconds = (bytes.length - 44) / 2 / RATE;
  for (const language of ["en", "ja"]) {
    const times: number[] = [];
    for (let run = 0; run < Number(values.runs); run += 1) {
      times.push(await transcribe(bytes, language));
    }
    times.sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)] ?? 0;
    const model = language === "en" ? "parakeet" : "whisper";
    console.log(`${name} ${model}: median ${median} ms, max ${times.at(-1)} ms`);
    if (language === "en" && seconds <= 3.5 && median > SHORT_BUDGET_MS) slow = true;
  }
}
if (slow) {
  console.error(`Slower than ${SHORT_BUDGET_MS} ms on a short recording.`);
  process.exit(1);
}
process.exit(0);
