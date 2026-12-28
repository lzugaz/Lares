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
}
const states = new Map<string, SpeechState>();

interface LocalSpeechOptions {
  /** Where the models are kept. */
  dir: string;
  /** The server earlier releases ran; it covers until the model is downloaded. */
  previous?: VoiceProvider;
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
   * At start: fetches what is missing, loads and warms the fast model, and then drops the old
   * download, which nothing needs once both models are on disk.
   */
  async prepare(signal: AbortSignal, previousCache?: string): Promise<void> {
    await downloadSpeechModel(this.options.dir, "parakeet", signal);
    const engine = await this.engine("parakeet");
    await this.queued(() => engine(new Float32Array(SPEECH_SAMPLE_RATE), "en"), signal);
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
    const engine = await this.engine(model);
    const texts: string[] = [];
    for (const chunk of speechChunks(samples)) {
      texts.push(await this.queued(() => engine(chunk, language), signal));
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

  private engine(id: SpeechModelId): Promise<SpeechEngine> {
    const { engines } = this.state();
    let engine = engines.get(id);
    if (!engine) {
      const load = this.options.load ?? loadSherpaEngine;
      engine = load(id, speechModelDir(this.options.dir, id));
      engines.set(id, engine);
      // A failed load is tried again by the next request.
      engine.catch(() => engines.delete(id));
    }
    return engine;
  }

  /** A request given up while it waits never starts; one already running takes under a second. */
  private queued<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
    const state = this.state();
    const result = state.queue.then(() => {
      signal.throwIfAborted();
      return work();
    });
    // The next one runs whether or not this one failed.
    const settled = () => {};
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
