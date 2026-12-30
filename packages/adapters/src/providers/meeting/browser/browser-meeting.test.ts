import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { personSentLink } from "../../../meetings/meeting-chat-join.js";
import type { BrowserMeetingDeps } from "./browser-meeting.js";
import { BrowserMeetingProvider } from "./browser-meeting.js";
import { MeetingStore } from "./meeting-store.js";
import type { MeetingRecorder, RecorderStatus } from "./recorder.js";

/** One second of a loud square wave as a WAV, like a chunk the recorder writes. */
function sound() {
  const wav = Buffer.alloc(44 + 32_000);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16_000, 24);
  wav.writeUInt32LE(32_000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(32_000, 40);
  for (let at = 44; at < wav.length; at += 2) wav.writeInt16LE(at % 40 < 20 ? 9000 : -9000, at);
  return wav;
}

const signal = new AbortController().signal;
let dataDir = "";
beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "meetings-"));
});
afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

function setup() {
  const computer = { id: "computer1", state: "running", providerRef: "ref", kind: "docker" };
  const recorder = {
    status: vi.fn(async (): Promise<RecorderStatus | undefined> => undefined),
    heartbeat: vi.fn(async () => undefined),
    chunk: vi.fn(async () => sound()),
    removeChunk: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
  };
  let now = 1_000;
  const provider = new BrowserMeetingProvider({
    prisma: {
      computer: { findUnique: async () => computer },
      meetingSession: { findUnique: async () => ({ spaceId: "s", userId: "u", botId: "b" }) },
    },
    sandbox: {},
    jobs: { enqueue: async () => undefined },
    dataDir,
    transcribe: async () => "We ship on Friday.",
    recorder: recorder as unknown as MeetingRecorder,
    now: () => now,
  } as unknown as BrowserMeetingDeps);
  const store = new MeetingStore(dataDir);
  return {
    provider,
    recorder,
    computer,
    pass: (ms: number) => {
      now += ms;
    },
    /** A meeting whose recorder is already running. */
    async launched(id: string) {
      await store.create(id, { createdAt: now, url: "https://meet.google.com/a", name: "Echo" });
      const state = (await store.read(id))!;
      await store.write(id, { ...state, launched: now, beatAt: now });
      return `computer1:${id}`;
    },
  };
}

const status = (patch: Partial<RecorderStatus>): RecorderStatus => ({
  state: "joined",
  beat: 1,
  chunks: 0,
  ...patch,
});

describe("meetings joined from a bot's computer", () => {
  it("collects sound, transcribes it here and hands over a transcript when the call ends", async () => {
    const { provider, recorder, launched } = setup();
    const id = await launched("m1");
    recorder.status.mockResolvedValue(status({ chunks: 1 }));
    expect(await provider.get(id, signal)).toMatchObject({ status: "joined" });
    expect(recorder.removeChunk).toHaveBeenCalledOnce();

    recorder.status.mockResolvedValue(status({ state: "ended", beat: 2, chunks: 2 }));
    await provider.get(id, signal);
    expect(recorder.remove).toHaveBeenCalledOnce();
    await vi.waitFor(async () => {
      expect(await provider.get(id, signal)).toMatchObject({
        status: "processing",
        recordingId: "m1",
      });
    });
    expect(await provider.downloadTranscript("m1")).toEqual([
      { speaker: "Meeting", startMs: 0, text: "We ship on Friday." },
      { speaker: "Meeting", startMs: 30_000, text: "We ship on Friday." },
    ]);
    // No sound is left once it is text, and nothing once the transcript is saved.
    expect(await readdir(path.join(dataDir, "meetings/m1"))).not.toContain("chunk-00000.wav");
    await provider.deleteRecording("m1");
    expect(await readdir(path.join(dataDir, "meetings"))).toEqual([]);
  });

  it.each([
    ["admission", "admission"],
    ["signin", "signin"],
    ["captcha", "captcha"],
    ["something new", "join"],
  ])("says why it gave up: %s", async (reason, error) => {
    const { provider, recorder, launched } = setup();
    const id = await launched("m2");
    recorder.status.mockResolvedValue(status({ state: "failed", reason }));
    expect(await provider.get(id, signal)).toMatchObject({ status: "failed", error });
  });

  it("does not leave a meeting hanging when its computer stops or its recorder freezes", async () => {
    const stopped = setup();
    const first = await stopped.launched("m3");
    stopped.computer.state = "stopped";
    expect(await stopped.provider.get(first, signal)).toMatchObject({ status: "failed" });
    expect(stopped.recorder.status).not.toHaveBeenCalled();

    const frozen = setup();
    const second = await frozen.launched("m4");
    frozen.recorder.status.mockResolvedValue(status({ state: "waiting" }));
    expect(await frozen.provider.get(second, signal)).toMatchObject({ status: "waiting" });
    frozen.pass(3 * 60_000);
    expect(await frozen.provider.get(second, signal)).toMatchObject({ status: "failed" });
  });

  it("tells the recorder to leave when asked", async () => {
    const { provider, recorder, launched } = setup();
    const id = await launched("m5");
    await provider.leave(id, signal);
    expect(recorder.heartbeat).toHaveBeenLastCalledWith(
      expect.anything(),
      "m5",
      true,
      expect.anything(),
    );
  });

  it("joins only a link the person sent", () => {
    const link = "https://meet.google.com/abc-defg-hij";
    expect(personSentLink(`join ${link}?pli=1, thanks`, link)).toBe(true);
    expect(personSentLink("join the standup", link)).toBe(false);
    expect(personSentLink("join https://meet.google.com/zzz-zzzz-zzz", link)).toBe(false);
  });
});

describe("meeting sound that cannot be transcribed", () => {
  it("leaves out one bad piece and keeps the rest", async () => {
    const store = new MeetingStore(dataDir);
    await store.create("m1", { createdAt: 0, url: "https://meet.google.com/x", name: "Wick" });
    const bad = sound();
    bad.fill(0, 44 + 16_000);
    await store.saveSound("m1", 0, bad);
    await store.saveSound("m1", 1, sound());
    const transcribe = async (wav: Uint8Array) => {
      if (wav.subarray(-200).every((byte) => byte === 0)) throw new Error("unreadable");
      return "We ship on Friday.";
    };
    let result = "pending";
    for (let look = 0; look < 4 && result === "pending"; look += 1) {
      result = await store.transcribe("m1", transcribe);
      await store.settled("m1");
    }
    expect(result).toBe("done");
    expect((await store.turns("m1")).map(({ text }) => text)).toEqual(["We ship on Friday."]);
  });

  it("keeps every piece while the transcriber does not work at all", async () => {
    const store = new MeetingStore(dataDir);
    await store.create("m2", { createdAt: 0, url: "https://meet.google.com/x", name: "Wick" });
    await store.saveSound("m2", 0, sound());
    const broken = async () => {
      throw new Error("still downloading");
    };
    for (let look = 0; look < 5; look += 1) {
      await store.transcribe("m2", broken);
      await store.settled("m2");
    }
    expect(await store.transcribe("m2", async () => "Hello.")).toBe("pending");
    await store.settled("m2");
    expect((await store.turns("m2")).map(({ text }) => text)).toEqual(["Hello."]);
  });
});
