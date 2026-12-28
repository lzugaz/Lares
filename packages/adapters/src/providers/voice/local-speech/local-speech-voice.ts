import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  AdapterContext,
  AdapterDescriptor,
  SpeechClip,
  VoiceCapabilities,
  VoiceInfo,
  VoiceProvider,
  VoiceSynthesizeRequest,
  VoiceTranscribeRequest,
  VoiceVerifyResult,
} from "@lares/adapter-kit";
import { ClientError } from "@lares/core";
import { bestEffort } from "@lares/logging";
import { decodeSpeechAudio, SPEECH_SAMPLE_RATE } from "./speech-audio.js";
import type { LoadSpeechEngine, SpeechEngine } from "./speech-engine.js";
import { loadSherpaEngine } from "./speech-engine.js";
import type { SpeechModelId } from "./speech-models.js";
import { downloadSpeechModel, hasSpeechModel, speechModelDir } from "./speech-models.js";

/** A file in the models folder, written once every model is downloaded. */
export const SPEECH_MODELS_READY = "ready";

/** The languages Parakeet v3 transcribes. The rest, and recordings with no hint, go to Whisper. */
const PARAKEET_LANGUAGES = new Set(
  "bg cs da de el en es et fi fr hr hu it lt lv mt nl pl pt ro ru sk sl sv uk".split(" "),
);
/**
 * The longest piece given to a model. Both keep the memory their longest run took: 28 second
 * pieces left the process at 3.4 GB, too near the API's 4 GB limit.
 */
const MAX_CHUNK_SAMPLES = 14 * SPEECH_SAMPLE_RATE;
const CUT_SEARCH_SAMPLES = 4 * SPEECH_SAMPLE_RATE;
const NOT_READY = "The speech model is still downloading. Try again in a few minutes.";
/** The download the Speaches server of earlier releases kept. */
const PREVIOUS_DOWNLOAD = "models--Systran--faster-whisper-small";

/** The models' files and loaded copies live for the whole process, shared by every instance. */
interface SpeechState {
  engines: Map<SpeechModelId, Promise<SpeechEngine>>;
  /** One transcription at a time: they would only slow each other on the same cores. */
  queue: Promise<unknown>;
  idle?: NodeJS.Timeout;
}
const states = new Map<string, SpeechState>();

interface LocalSpeechOptions {
  /** Where the models are kept. */
  dir: string;
  /** The server earlier releases ran; it covers until the model is downloaded. */
  previous?: VoiceProvider;
  /** Where memory is short: one model at a time, and none after `idleMs` without a recording. */
  holdsOne?: boolean;
  idleMs?: number;
  load?: LoadSpeechEngine;
  decode?: typeof decodeSpeechAudio;
}

/** Transcribes inside this process, with no server and nothing leaving the computer. */
export class LocalSpeechVoiceProvider implements VoiceProvider {
  constructor(
    private readonly id: string,
    private readonly options: LocalSpeechOptions,
  ) {}

  describe(): AdapterDescriptor<VoiceCapabilities> {
    return {
      id: this.id,
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { catalog: false, synthesize: false, transcribe: true },
    };
  }

  async verify(): Promise<VoiceVerifyResult> {
    return (await this.available("en")) ? { ok: true } : { ok: false, message: NOT_READY };
  }

  async listVoices(): Promise<VoiceInfo[]> {
    return [];
  }

  async synthesize(_request: VoiceSynthesizeRequest): Promise<SpeechClip> {
    throw new Error("This provider transcribes only.");
  }

  /**
   * At start: fetches what is missing, loads the fast model, and then drops the old download,
   * which nothing needs once both models are on disk.
   */
  async prepare(signal: AbortSignal, previousCache?: string): Promise<void> {
    await downloadSpeechModel(this.options.dir, "parakeet", signal);
    await this.queued(() => this.engine("parakeet"), signal);
    await downloadSpeechModel(this.options.dir, "whisper", signal);
    // Tells the desktop app that the previous release's server is no longer needed.
    await writeFile(path.join(this.options.dir, SPEECH_MODELS_READY), "");
    if (previousCache) {
      await bestEffort(
        "drop the previous speech model",
        rm(path.join(previousCache, PREVIOUS_DOWNLOAD), { recursive: true, force: true }),
      );
    }
  }

  async transcribe(request: VoiceTranscribeRequest, context: AdapterContext) {
    const signal = request.signal ?? context.signal;
    const language = request.language?.trim().split(/[-_]/)[0]?.toLowerCase() ?? "";
    const model = await this.available(language);
    if (!model) {
      const notReady = (cause?: unknown) =>
        new ClientError("SERVICE_UNAVAILABLE", NOT_READY, undefined, { cause });
      if (!this.options.previous?.transcribe) throw notReady();
      try {
        return await this.options.previous.transcribe(request, context);
      } catch (error) {
        signal.throwIfAborted();
        // A fresh install has the previous server but no model in it.
        throw notReady(error);
      }
    }
    const samples = await (this.options.decode ?? decodeSpeechAudio)(request.audio, signal);
    // Silence is how a call or a pressed microphone asks for the model to be loaded.
    if (samples.every((sample) => sample === 0)) {
      await this.queued(() => this.engine(model), signal);
      return { text: "" };
    }
    const texts: string[] = [];
    for (const chunk of speechChunks(samples)) {
      const work = async () => (await this.engine(model)).transcribe(chunk, language);
      texts.push(await this.queued(work, signal));
    }
    return { text: texts.filter(Boolean).join(" ") };
  }

  /** The model to use for `language`, or nothing while none is downloaded. */
  private async available(language: string): Promise<SpeechModelId | undefined> {
    const preferred: SpeechModelId = PARAKEET_LANGUAGES.has(language) ? "parakeet" : "whisper";
    if (await hasSpeechModel(this.options.dir, preferred)) return preferred;
    // With no hint, Parakeet still finds a European language by itself.
    if (!language && (await hasSpeechModel(this.options.dir, "parakeet"))) return "parakeet";
    return undefined;
  }

  private state(): SpeechState {
    let state = states.get(this.options.dir);
    if (!state) {
      state = { engines: new Map(), queue: Promise.resolve() };
      states.set(this.options.dir, state);
    }
    return state;
  }

  /** Only called from the queue, so no model is taken away mid-transcription. */
  private async engine(id: SpeechModelId): Promise<SpeechEngine> {
    const { engines } = this.state();
    if (this.options.holdsOne) {
      for (const other of engines.keys()) if (other !== id) await this.unload(other);
    }
    let engine = engines.get(id);
    if (!engine) {
      const load = this.options.load ?? loadSherpaEngine;
      const loading = load(id, speechModelDir(this.options.dir, id));
      engine = loading;
      engines.set(id, loading);
      const forget = () => {
        if (engines.get(id) === loading) engines.delete(id);
      };
      // A failed load, or an engine that died, is started again by the next request.
      void loading.then((loaded) => loaded.closed.then(forget), forget);
    }
    return engine;
  }

  private async unload(id: SpeechModelId) {
    const { engines } = this.state();
    const engine = engines.get(id);
    engines.delete(id);
    if (engine)
      await bestEffort(
        "free a speech model",
        engine.then((loaded) => loaded.close()),
      );
  }

  private unloadWhenIdle() {
    const { idleMs, holdsOne } = this.options;
    if (!holdsOne || !idleMs) return;
    const state = this.state();
    clearTimeout(state.idle);
    state.idle = setTimeout(() => {
      const free = async () => {
        for (const id of state.engines.keys()) await this.unload(id);
      };
      state.queue = state.queue.then(free);
    }, idleMs);
    state.idle.unref();
  }

  /** A request given up while it waits never starts. */
  private queued<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
    const state = this.state();
    const result = state.queue.then(() => {
      signal.throwIfAborted();
      return work();
    });
    // The next one runs whether or not this one failed.
    const settled = () => this.unloadWhenIdle();
    state.queue = result.then(settled, settled);
    return result;
  }
}

/** Cuts a long recording at its quietest tenth of a second near each limit. */
export function speechChunks(samples: Float32Array): Float32Array[] {
  const chunks: Float32Array[] = [];
  let start = 0;
  const window = SPEECH_SAMPLE_RATE / 10;
  while (samples.length - start > MAX_CHUNK_SAMPLES) {
    let cut = start + MAX_CHUNK_SAMPLES;
    let quietest = Number.POSITIVE_INFINITY;
    for (
      let at = start + MAX_CHUNK_SAMPLES - CUT_SEARCH_SAMPLES;
      at + window <= start + MAX_CHUNK_SAMPLES;
      at += window
    ) {
      let energy = 0;
      for (let index = at; index < at + window; index += 1) energy += (samples[index] ?? 0) ** 2;
      if (energy < quietest) {
        quietest = energy;
        cut = at + window / 2;
      }
    }
    chunks.push(samples.subarray(start, cut));
    start = cut;
  }
  chunks.push(samples.subarray(start));
  return chunks;
}
