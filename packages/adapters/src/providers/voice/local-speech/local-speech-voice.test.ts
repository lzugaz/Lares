import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { speechChunks } from "./local-speech-voice.js";
import { readWav } from "./speech-audio.js";
import { downloadSpeechModel } from "./speech-models.js";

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
