import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { deferred } from "@lares/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalSpeechVoiceProvider, speechChunks } from "./local-speech-voice.js";
import { readWav } from "./speech-audio.js";
import { downloadSpeechModel, SPEECH_MODELS, speechModelDir } from "./speech-models.js";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function folder() {
  const dir = await mkdtemp(path.join(tmpdir(), "speech-test-"));
  dirs.push(dir);
  return dir;
}

describe("speech model download", () => {
  const model = (sha256: string) => ({
    repo: "example/model",
    revision: "0123456789abcdef",
    files: [{ name: "tokens.txt", size: 2, sha256 }],
  });
  const fetcher = vi.fn(async () => new Response("hi")) as unknown as typeof fetch;
  const signal = new AbortController().signal;

  it("names a file only once its hash matches", async () => {
    const dir = await folder();
    await expect(
      downloadSpeechModel(dir, "parakeet", signal, fetcher, model("0".repeat(64))),
    ).rejects.toThrow(/checksum/);
    expect(await readdir(path.join(dir, "parakeet-0123456789ab"))).toEqual([]);
    const sha256 = createHash("sha256").update("hi").digest("hex");
    await downloadSpeechModel(dir, "parakeet", signal, fetcher, model(sha256));
    expect(await readdir(path.join(dir, "parakeet-0123456789ab"))).toEqual(["tokens.txt"]);
  });
});

describe("speech audio", () => {
  it("reads stereo 48 kHz WAV as mono 16 kHz", () => {
    const wav = Buffer.alloc(44 + 12);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(48, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(2, 22);
    wav.writeUInt32LE(48_000, 24);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(12, 40);
    for (let at = 44; at < 56; at += 2) wav.writeInt16LE(16_384, at);
    expect(readWav(wav)).toEqual(new Float32Array([0.5]));
    expect(readWav(Buffer.from("OggS not a wave file"))).toBeNull();
  });

  it("cuts a long recording where it is quiet", () => {
    const samples = new Float32Array(16_000 * 40).fill(0.5);
    samples.fill(0, 16_000 * 26, 16_000 * 26 + 1_600);
    const chunks = speechChunks(samples);
    expect(chunks.map((chunk) => chunk.length)).toEqual([16_000 * 26 + 800, 16_000 * 14 - 800]);
  });
});

describe("local transcription queue", () => {
  it("never starts a recording whose caller gave up while it waited", async () => {
    const dir = await folder();
    const model = speechModelDir(dir, "parakeet");
    await mkdir(model, { recursive: true });
    // Sparse files: only their sizes are looked at.
    for (const file of SPEECH_MODELS.parakeet.files) {
      await writeFile(path.join(model, file.name), "");
      await truncate(path.join(model, file.name), file.size);
    }
    const started = deferred<void>();
    const release = deferred<string>();
    const engine = vi.fn(async () => {
      started.resolve();
      return release.promise;
    });
    const provider = new LocalSpeechVoiceProvider("whisper", {
      dir,
      load: async () => engine,
      decode: async () => new Float32Array(16_000),
    });
    const transcribe = (signal: AbortSignal) =>
      provider.transcribe(
        { audio: new Uint8Array(1), mimeType: "audio/wav", apiKey: "", language: "en", signal },
        { operationId: "o", traceId: "t", spaceId: "s", userId: "u", signal },
      );
    const running = transcribe(new AbortController().signal);
    await started.promise;
    const abandoned = new AbortController();
    const waiting = transcribe(abandoned.signal);
    abandoned.abort();
    release.resolve("first");
    await expect(running).resolves.toEqual({ text: "first" });
    await expect(waiting).rejects.toThrow();
    expect(engine).toHaveBeenCalledTimes(1);
  });
});
