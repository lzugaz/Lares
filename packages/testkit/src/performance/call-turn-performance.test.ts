/**
 * Where the wait goes in one turn of a call, from the caller falling silent to the bot's voice.
 *
 *   VERIFY_DATABASE=1 DATABASE_URL=<migrated database> pnpm perf:call
 *
 * The web app's call, the API and the Pi runtime are the real code. Faked, and so identical
 * between runs: the browser's microphone and audio player, and on loopback the model, the speech
 * to text and the voice. Their speeds are the constants below; a real computer's differ.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { discardBotIntroRun } from "../discard-bot-intro.js";
import { sessionCookieHeader } from "../index.js";
import { asSystem } from "../system-db.js";

const enabled =
  process.env.PERF_CALL === "1" &&
  process.env.VERIFY_DATABASE === "1" &&
  Boolean(process.env.DATABASE_URL);

/** Parakeet on a short clip. */
const TRANSCRIBE_MS = 170;
/** A voice renders for as long as its text is. */
const speakMs = (text: string) => 80 + text.length * 8;
const FIRST_TOKEN_MS = 400;
const WORD_MS = 40;
const CLIP_MS = 1_200;
const RUNS = Number(process.env.PERF_CALL_RUNS ?? 3);
const ORIGIN = "http://127.0.0.1:5173";

/** What the caller says: stretches of voice, and the quiet between them. */
type Part = { say: string; ms: number } | { quietMs: number };
type Scenario = { name: string; caller: Part[]; reply: string };

const SCENARIOS: Scenario[] = [
  {
    name: "short question",
    caller: [{ say: "What time is my first meeting?", ms: 1_500 }],
    reply: "It starts at half past nine. You have time for a coffee before it.",
  },
  {
    name: "long first sentence",
    caller: [{ say: "Can you tell me about tomorrow?", ms: 1_500 }],
    reply:
      "Tomorrow you have the planning review at nine, then lunch with the design team, and nothing at all after three. Shall I move the dentist?",
  },
  {
    name: "pause mid-thought",
    caller: [
      { say: "Remind me to call the plumber and", ms: 1_500 },
      { quietMs: 900 },
      { say: "order the new filter.", ms: 1_200 },
    ],
    reply: "I will remind you about both.",
  },
];

const marks = new Map<string, number>();
const mark = (name: string) => {
  if (!marks.has(name)) marks.set(name, performance.now());
};

/** The microphone: what it hears now, and what a transcriber would make of it so far. */
const microphone = {
  level: 0,
  words: "",
  async speak(parts: Part[]) {
    this.words = "";
    for (const part of parts) {
      if ("quietMs" in part) {
        this.level = 0;
        await sleep(part.quietMs);
        continue;
      }
      this.level = 0.2;
      // A transcriber asked midway hears only the words said by then.
      const words = part.say.split(" ");
      const before = this.words;
      for (const [index] of words.entries()) {
        await sleep(part.ms / words.length);
        this.words = `${before} ${words.slice(0, index + 1).join(" ")}`.trim();
      }
    }
    this.level = 0;
    mark("silence");
  },
};

/** The player: when each clip started and when it was cut off. */
const player = { playing: false, stoppedAt: 0 };

function fakeBrowser(api: (path: string, init: RequestInit) => Promise<Response>) {
  const track = { stop() {}, getSettings: () => ({ echoCancellation: true }), label: "fake" };
  vi.stubGlobal("navigator", {
    language: "en-US",
    userAgent: "perf",
    mediaDevices: {
      getUserMedia: async () => ({
        active: true,
        getTracks: () => [track],
        getAudioTracks: () => [track],
      }),
    },
  });
  vi.stubGlobal(
    "AudioContext",
    class {
      state = "running";
      createMediaStreamSource = () => ({ connect() {} });
      createAnalyser = () => ({
        fftSize: 2048,
        getFloatTimeDomainData: (samples: Float32Array) => samples.fill(microphone.level),
      });
      resume = async () => {};
      close = async () => {};
    },
  );
  vi.stubGlobal(
    "MediaRecorder",
    class {
      state = "inactive";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      private slices: ReturnType<typeof setInterval> | undefined;
      private slice = () =>
        this.ondataavailable?.({ data: new Blob([new Uint8Array(8_000)], { type: "audio/webm" }) });
      start(every: number) {
        this.state = "recording";
        this.slices = setInterval(this.slice, every);
      }
      stop() {
        clearInterval(this.slices);
        this.state = "inactive";
        mark("ended");
        queueMicrotask(() => {
          this.slice();
          this.onstop?.();
        });
      }
    },
  );
  vi.stubGlobal(
    "Audio",
    class {
      src = "";
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      playbackRate = 1;
      defaultPlaybackRate = 1;
      private timer: ReturnType<typeof setTimeout> | undefined;
      play() {
        if (!this.src.startsWith("blob:")) return Promise.resolve();
        mark("playing");
        player.playing = true;
        this.timer = setTimeout(() => {
          player.playing = false;
          this.onended?.();
        }, CLIP_MS);
        return Promise.resolve();
      }
      pause() {
        clearTimeout(this.timer);
        if (player.playing) player.stoppedAt = performance.now();
        player.playing = false;
      }
      removeAttribute() {
        this.src = "";
      }
      load() {}
    },
  );
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const request =
      input instanceof Request
        ? new Request(input, init)
        : new Request(new URL(String(input), ORIGIN), init);
    const { pathname, search } = new URL(request.url);
    const body = request.method === "GET" ? undefined : await request.text();
    if (pathname === "/api/voice/transcribe") marks.set("upload", performance.now());
    const stage = {
      "/rpc/threads/send": "send",
      "/rpc/voice/prepare": "sentence",
    }[pathname];
    if (stage) mark(stage);
    const response = await api(`${pathname}${search}`, {
      method: request.method,
      headers: request.headers,
      body,
      signal: init?.signal ?? request.signal,
    });
    if (pathname === "/api/voice/transcribe") {
      // The last words asked for, early or not, are the ones the turn goes on with.
      marks.set("text", performance.now());
    }
    if (pathname === "/api/voice/speak") mark("spoken");
    return response;
  });
}

/** The model and the two speech services, at their stated speeds. */
async function fakeServices(reply: () => string) {
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString("latin1");
    const url = request.url ?? "";
    const json = (value: unknown) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
    };
    if (url.endsWith("/models")) return json({ data: [{ id: "perf-model" }] });
    if (url.endsWith("/audio/voices")) return json({ voices: ["af_heart"] });
    if (url.endsWith("/audio/transcriptions")) {
      const heard = microphone.words;
      await sleep(TRANSCRIBE_MS);
      return json({ text: heard });
    }
    if (url.endsWith("/audio/speech")) {
      await sleep(speakMs((JSON.parse(body) as { input: string }).input));
      response.writeHead(200, { "content-type": "audio/mpeg" });
      return response.end(Buffer.alloc(2_000, 1));
    }
    if (!url.endsWith("/chat/completions")) {
      response.writeHead(404);
      return response.end();
    }
    // Only the turn's own request is timed, not what the server asks the model on the side.
    const turn = body.includes('"tools"') && marks.has("send") && !marks.has("model");
    if (turn) mark("model");
    await sleep(FIRST_TOKEN_MS);
    if (turn) mark("token");
    response.writeHead(200, { "content-type": "text/event-stream" });
    const send = (delta: unknown, finish: string | null = null) =>
      response.write(
        `data: ${JSON.stringify({ id: "perf", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
      );
    send({ role: "assistant" });
    for (const word of (turn ? reply() : "DONE").match(/\S+\s*/g) ?? []) {
      send({ content: word });
      await sleep(WORD_MS);
    }
    send({}, "stop");
    response.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

type CallApp = {
  startCall(call: Record<string, unknown>): void;
  endCall(): void;
  getSnapshot(): { phase: string; exchanges: Array<{ role: string; text: string }> } | null;
};

const STAGES = [
  ["end of turn decided", "silence", "ended"],
  ["speech to text* still to wait", "ended", "send"],
  ["run started, context built", "send", "model"],
  ["model's first token*", "model", "token"],
  ["first words reach the call*", "token", "sentence"],
  ["first sound made*", "sentence", "spoken"],
  ["sound playing", "spoken", "playing"],
  ["TOTAL: silence to sound", "silence", "playing"],
] as const;

describe.skipIf(!enabled)("call turn timing", () => {
  let reply = "";
  let services: Awaited<ReturnType<typeof fakeServices>>;
  let dataDir = "";
  let stop: () => Promise<void>;
  let call: CallApp;
  let botId = "";
  let browserApi: (path: string, init: RequestInit) => Promise<Response>;

  beforeAll(async () => {
    services = await fakeServices(() => reply);
    dataDir = mkdtempSync(path.join(tmpdir(), "lares-perf-call-"));
    process.env.MCP_ALLOW_PRIVATE_ENDPOINT = "true";
    process.env.LARES_LOCAL_TRANSCRIPTION_URL = services.url;
    process.env.LARES_LOCAL_SPEECH_URL = services.url;
    const { createApp } = await import("@lares/api/app");
    const handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      realtimeDatabaseUrl: process.env.DATABASE_URL!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "pi",
      wakeupDriver: "memory",
      signupsEnabled: "true",
      authUrl: ORIGIN,
      webOrigin: ORIGIN,
      encryptionKey: "offline-call-timing-encryption-key",
    });
    stop = handles.stop;
    const signup = await handles.app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({
        email: `perf-${Date.now()}@example.test`,
        password: "synthetic-perf-password-12",
        name: "Perf",
      }),
    });
    const cookie = sessionCookieHeader(signup);
    const api = async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      headers.set("cookie", cookie);
      headers.set("origin", ORIGIN);
      return handles.app.request(url, { ...init, headers });
    };
    const rpc = async <T>(procedure: string, input: unknown) => {
      const response = await api(`/rpc/${procedure}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: input }),
      });
      const text = await response.text();
      expect(response.status, `${procedure}: ${text}`).toBeLessThan(400);
      return (JSON.parse(text) as { json: T }).json;
    };
    await rpc("models/connect", {
      provider: "openai-compatible",
      modelId: "perf-model",
      baseUrl: services.url,
      apiKey: "perf",
      contextWindow: 160_000,
      maxTokens: 4_096,
    });
    botId = (
      await rpc<{ id: string }>("bots/create", {
        name: "Ada",
        title: "",
        description: "",
        instructions: "",
        notifyOnFinish: false,
      })
    ).id;
    await discardBotIntroRun(
      {
        app: handles.app,
        prisma: asSystem(handles.prisma),
        jobs: handles.jobs,
        runtime: handles.runtime,
      },
      cookie,
      botId,
    );
    browserApi = api;
    vi.doMock("../../../../apps/web/src/lib/calls/call-sound-player.js", () => ({
      playCallSound: () => () => {},
    }));
    vi.doMock("../../../../apps/web/src/lib/calls/call-pickup.js", () => ({
      pickUp: async () => {},
    }));
    // Named at run time: the web app's sources are not part of this package's typecheck.
    const web = "../../../../apps/web/src/lib";
    const { i18n } = await import(`${web}/locale/i18n.js`);
    i18n.loadAndActivate({ locale: "en", messages: {} });
    call = await import(`${web}/calls/call-session.js`);
  }, 120_000);

  afterAll(async () => {
    call?.endCall();
    vi.unstubAllGlobals();
    await stop?.();
    services?.close();
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  const until = async (what: string, met: () => boolean) => {
    const deadline = Date.now() + 20_000;
    while (!met()) {
      if (Date.now() > deadline)
        throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(call.getSnapshot())}`);
      await sleep(5);
    }
  };
  const listening = () => call.getSnapshot()?.phase === "listening";
  const startCall = async () => {
    call.startCall({ botId, botName: "Ada", transcribe: true, partials: true });
    await until("the call to connect", listening);
    await sleep(300);
  };

  it("times each stage of a turn", async () => {
    // Here rather than in beforeAll: stubbed globals are undone before each test.
    fakeBrowser(browserApi);
    const report: string[] = [];
    for (const scenario of SCENARIOS) {
      const samples: number[][] = [];
      const heard: string[] = [];
      for (let run = 0; run < RUNS; run += 1) {
        reply = scenario.reply;
        await startCall();
        marks.clear();
        await microphone.speak(scenario.caller);
        await until("the reply to play", () => marks.has("playing"));
        samples.push(STAGES.map(([, from, to]) => marks.get(to)! - marks.get(from)!));
        await until("the turn to end", listening);
        const said = call.getSnapshot()!.exchanges.filter((line) => line.role === "user");
        heard.push(said.map((line) => line.text).join(" | "));
        call.endCall();
      }
      report.push(`\n${scenario.name} — heard as: ${[...new Set(heard)].join(" / ")}`);
      for (const [index, [label]] of STAGES.entries()) {
        const values = samples.map((sample) => sample[index]!).sort((a, b) => a - b);
        report.push(
          `  ${label.padEnd(30)}${String(Math.round(values[values.length >> 1]!)).padStart(6)} ms`,
        );
      }
    }

    // Cutting in: how long the bot keeps talking once the caller starts.
    reply = SCENARIOS[1]!.reply;
    await startCall();
    await microphone.speak(SCENARIOS[1]!.caller);
    await until("the reply to play", () => player.playing);
    await sleep(500);
    const from = performance.now();
    player.stoppedAt = 0;
    microphone.words = "Stop, that is enough.";
    microphone.level = 0.2;
    await until("the bot to stop", () => player.stoppedAt > 0);
    microphone.level = 0;
    report.push(
      `\nbarge-in: the bot stops ${Math.round(player.stoppedAt - from)} ms after the caller starts`,
    );
    call.endCall();

    process.stdout.write(
      `\nCall turn, median of ${RUNS}. Stages marked * follow the computer or the model: here ` +
        `speech to text ${TRANSCRIBE_MS} ms, first token ${FIRST_TOKEN_MS} ms then ${WORD_MS} ms a ` +
        `word, voice ${speakMs("")} ms plus ${speakMs("x") - speakMs("")} ms a character.\n${report.join("\n")}\n`,
    );
  }, 180_000);
});
