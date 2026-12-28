import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { deferred } from "@lares/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalSpeechVoiceProvider, speechChunks } from "./local-speech-voice.js";
import { decodeSpeechAudio, MAX_SPEECH_SECONDS, readWav } from "./speech-audio.js";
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

  const wavHeader = (rate: number, channels: number, bytes: number) => {
    const wav = Buffer.alloc(44 + bytes);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(36 + bytes, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(channels, 22);
    wav.writeUInt32LE(rate, 24);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(bytes, 40);
    return wav;
  };

  it("refuses a header that would size a huge allocation, and a recording past the limit", () => {
    expect(() => readWav(wavHeader(1, 1, 2))).toThrow(/could not be read/);
    expect(() => readWav(wavHeader(16_000, 500, 1_000))).toThrow(/could not be read/);
    const long = wavHeader(8_000, 1, (MAX_SPEECH_SECONDS + 1) * 16_000);
    expect(() => readWav(long)).toThrow(/longer than 10 minutes/);
  });

  const hasFfmpeg = (() => {
    try {
      execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  })();

  it.skipIf(!hasFfmpeg)("opens no playlist or file list that names another file", async () => {
    const dir = await folder();
    const secret = path.join(dir, "secret.wav");
    await writeFile(secret, wavHeader(16_000, 1, 32_000));
    const hls = `#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nfile://${secret}\n#EXT-X-ENDLIST\n`;
    await expect(decodeSpeechAudio(Buffer.from(hls))).rejects.toThrow();
    const list = `ffconcat version 1.0\nfile ${secret}\n`;
    await expect(decodeSpeechAudio(Buffer.from(list))).rejects.toThrow(/not on whitelist/);
  });

  const encoded = async (name: string, seconds: number) => {
    const file = path.join(await folder(), name);
    execFileSync(
      "ffmpeg",
      [
        "-f",
        "lavfi",
        "-i",
        `sine=frequency=300:duration=${seconds}`,
        "-c:a",
        name.endsWith(".m4a") ? "aac" : "libopus",
        "-b:a",
        "8k",
        file,
      ],
      { stdio: "ignore" },
    );
    return readFile(file);
  };

  it.skipIf(!hasFfmpeg)("decodes voice notes and phone recordings to 16 kHz", async () => {
    for (const name of ["note.ogg", "call.webm", "memo.m4a"]) {
      const samples = await decodeSpeechAudio(await encoded(name, 3));
      expect(samples.length / 16_000).toBeCloseTo(3, 0);
    }
  });

  it.skipIf(!hasFfmpeg)(
    "refuses a small file that decodes to more than the limit",
    async () => {
      for (const name of ["note.ogg", "call.webm"]) {
        const bytes = await encoded(name, MAX_SPEECH_SECONDS + 30);
        await expect(decodeSpeechAudio(bytes)).rejects.toThrow(/longer than 10 minutes/);
      }
    },
    60_000,
  );

  it("cuts a long recording where it is quiet", () => {
    const samples = new Float32Array(16_000 * 20).fill(0.5);
    samples.fill(0, 16_000 * 12, 16_000 * 12 + 1_600);
    const chunks = speechChunks(samples);
    expect(chunks.map((chunk) => chunk.length)).toEqual([16_000 * 12 + 800, 16_000 * 8 - 800]);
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
      load: async () => ({
        transcribe: engine,
        close: async () => {},
        closed: new Promise(() => {}),
      }),
      decode: async () => new Float32Array(16_000).fill(0.1),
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

describe("while no model is downloaded", () => {
  it("says so when the previous transcriber cannot answer either", async () => {
    const provider = new LocalSpeechVoiceProvider("whisper", {
      dir: await folder(),
      previous: {
        transcribe: async () => {
          throw new Error("404 model not found");
        },
      } as never,
    });
    const signal = new AbortController().signal;
    await expect(
      provider.transcribe(
        { audio: new Uint8Array(1), mimeType: "audio/wav", apiKey: "" },
        { operationId: "o", traceId: "t", spaceId: "s", userId: "u", signal },
      ),
    ).rejects.toThrow(/still downloading/);
  });
});

describe("a computer short of memory", () => {
  const downloaded = async () => {
    const dir = await folder();
    for (const id of ["parakeet", "whisper"] as const) {
      const model = speechModelDir(dir, id);
      await mkdir(model, { recursive: true });
      for (const file of SPEECH_MODELS[id].files) {
        await writeFile(path.join(model, file.name), "");
        await truncate(path.join(model, file.name), file.size);
      }
    }
    return dir;
  };
  const run = async (options: { holdsOne: boolean; idleMs?: number }) => {
    const events: string[] = [];
    const provider = new LocalSpeechVoiceProvider("whisper", {
      ...options,
      dir: await downloaded(),
      decode: async () => new Float32Array(16_000).fill(0.1),
      load: async (id) => {
        events.push(`load ${id}`);
        return {
          transcribe: async () => id,
          close: async () => void events.push(`free ${id}`),
          closed: new Promise<void>(() => {}),
        };
      },
    });
    const say = (language: string) => {
      const signal = new AbortController().signal;
      return provider.transcribe(
        { audio: new Uint8Array(1), mimeType: "audio/wav", apiKey: "", language },
        { operationId: "o", traceId: "t", spaceId: "s", userId: "u", signal },
      );
    };
    return { events, say };
  };

  it("frees one model before loading the other", async () => {
    const { events, say } = await run({ holdsOne: true });
    await say("en");
    await say("ja");
    expect(events).toEqual(["load parakeet", "free parakeet", "load whisper"]);
  });

  it("keeps both where there is room", async () => {
    const { events, say } = await run({ holdsOne: false, idleMs: 5 });
    await say("en");
    await say("ja");
    await say("en");
    expect(events).toEqual(["load parakeet", "load whisper"]);
  });

  it("frees an unused model, and loads it again when asked", async () => {
    const { events, say } = await run({ holdsOne: true, idleMs: 20 });
    await say("en");
    await vi.waitFor(() => expect(events).toContain("free parakeet"));
    await expect(say("en")).resolves.toEqual({ text: "parakeet" });
    expect(events).toEqual(["load parakeet", "free parakeet", "load parakeet"]);
  });
});
