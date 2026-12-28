/**
 * Runs inside the built server image under the API's memory limit: downloads the speech models,
 * then transcribes a WAV and the WebM/Opus and M4A made from it with the image's own ffmpeg.
 * The clip is a synthetic voice (Kokoro, Apache-2.0).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { localTranscriber } from "@lares/adapters";

const WORDS = "open a new tab";
const provider = localTranscriber();
if (!provider) throw new Error("This image has no built-in transcriber.");

const signal = new AbortController().signal;
const context = { operationId: "o", traceId: "t", spaceId: "s", userId: "u", signal };
/** The container's peak so far, from whichever cgroup version the host has. */
const peakMb = () => {
  for (const file of ["memory.peak", "memory/memory.max_usage_in_bytes"]) {
    try {
      return Math.round(Number(readFileSync(`/sys/fs/cgroup/${file}`, "utf8")) / 1e6);
    } catch {}
  }
  return -1;
};
const report = (what: string, since: number) =>
  console.log(`${what}: ${Math.round(performance.now() - since)} ms, peak ${peakMb()} MB`);
const transcribe = async (file: string, language: string) => {
  const audio = readFileSync(file);
  const request = { audio, mimeType: "audio/unknown", apiKey: "", language };
  return (await provider.transcribe(request, context)).text;
};

const wav = "/check/open-a-new-tab.wav";
execFileSync("ffmpeg", ["-loglevel", "error", "-i", wav, "-c:a", "libopus", "/tmp/clip.webm"]);
execFileSync("ffmpeg", ["-loglevel", "error", "-i", wav, "-c:a", "aac", "/tmp/clip.m4a"]);

let start = performance.now();
await provider.prepare(signal);
report("download if missing, load and warm", start);
for (const file of [wav, "/tmp/clip.webm", "/tmp/clip.m4a"]) {
  start = performance.now();
  const text = await transcribe(file, "en");
  report(`${file} "${text}"`, start);
  if (
    !text
      .toLowerCase()
      .replace(/[^a-z ]/g, "")
      .includes(WORDS)
  ) {
    throw new Error(`Expected "${WORDS}".`);
  }
}
// Whisper loaded beside Parakeet is the most memory transcription takes.
start = performance.now();
await transcribe(wav, "ja");
report("with both models loaded", start);
process.exit(0);
