import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import path from "node:path";
import { SPEECH_SAMPLE_RATE } from "./speech-audio.js";
import type { SpeechModelId } from "./speech-models.js";

/** A loaded model. `language` is a two-letter hint, empty to let the model decide. */
export interface SpeechEngine {
  transcribe(samples: Float32Array, language: string): Promise<string>;
  /** Gives the model's memory back. */
  close(): Promise<void>;
  /** Settles once the engine is gone, closed or not. */
  closed: Promise<void>;
}
export type LoadSpeechEngine = (id: SpeechModelId, dir: string) => Promise<SpeechEngine>;

const MAX_THREADS = 4;

/**
 * The child's whole program. A model has a process of its own because sherpa-onnx in a running
 * process gives back only part of what it took: about 1.5 GB stayed after both models were freed.
 */
const WORKER = `
const sherpa = require(process.argv[1]);
let recognizer, config, language = "";
const run = async ({ samples, hint }) => {
  const whisper = config.modelConfig.whisper;
  if (whisper && hint !== language) {
    language = hint;
    recognizer.setConfig({ ...config, modelConfig: { ...config.modelConfig, whisper: { ...whisper, language } } });
  }
  const stream = recognizer.createStream();
  // Japanese or Chinese speech needs more tokens a second than the default 6 allows.
  if (whisper) stream.setOption("max_tokens_per_second", "16");
  stream.acceptWaveform({ sampleRate: config.featConfig.sampleRate, samples });
  return (await recognizer.decodeAsync(stream)).text.trim();
};
process.on("disconnect", () => process.exit(0));
process.on("message", async (message) => {
  try {
    if (message.config) {
      config = message.config;
      recognizer = await sherpa.OfflineRecognizer.createAsync(config);
      await run({ samples: new Float32Array(config.featConfig.sampleRate), hint: "en" });
      process.send({ text: "" });
    } else process.send({ text: await run(message) });
  } catch (error) {
    process.send({ error: String(error && error.message || error) });
  }
});
`;

function modelConfig(id: SpeechModelId, dir: string) {
  const file = (name: string) => path.join(dir, name);
  const model =
    id === "parakeet"
      ? {
          transducer: {
            encoder: file("encoder.int8.onnx"),
            decoder: file("decoder.int8.onnx"),
            joiner: file("joiner.int8.onnx"),
          },
          tokens: file("tokens.txt"),
          modelType: "nemo_transducer",
        }
      : {
          whisper: {
            encoder: file("small-encoder.int8.onnx"),
            decoder: file("small-decoder.int8.onnx"),
            task: "transcribe",
            language: "",
            tailPaddings: -1,
          },
          tokens: file("small-tokens.txt"),
        };
  return {
    featConfig: { sampleRate: SPEECH_SAMPLE_RATE, featureDim: 80 },
    modelConfig: { ...model, numThreads: Math.min(MAX_THREADS, availableParallelism()) },
  };
}

/** One request at a time: the caller queues them. */
function ask(child: ChildProcess, message: object): Promise<string> {
  return new Promise((resolve, reject) => {
    const stopped = () => reject(new Error("The speech engine stopped."));
    if (!child.connected) return stopped();
    const answer = (reply: unknown) => {
      child.off("exit", stopped);
      const { text, error } = reply as { text?: string; error?: string };
      if (error === undefined) resolve(text ?? "");
      else reject(new Error(error));
      child.unref();
      child.channel?.unref();
    };
    child.ref();
    child.channel?.ref();
    child.once("message", answer);
    child.once("exit", stopped);
    child.send(message, (error) => error && stopped());
  });
}

/** sherpa-onnx (Apache-2.0), in a child process that lives as long as the model is loaded. */
export const loadSherpaEngine: LoadSpeechEngine = async (id, dir) => {
  const sherpa = createRequire(import.meta.url).resolve("sherpa-onnx-node");
  const { PATH, SystemRoot, ELECTRON_RUN_AS_NODE } = process.env;
  // The models folder is in the user's data, so the child never holds the app's own folder open.
  const child = spawn(process.execPath, ["-e", WORKER, sherpa], {
    cwd: dir,
    env: { PATH, SystemRoot, ELECTRON_RUN_AS_NODE },
    stdio: ["ignore", "ignore", "inherit", "ipc"],
    serialization: "advanced",
  });
  const closed = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
  const close = () => {
    child.kill("SIGKILL");
    child.ref();
    return closed;
  };
  try {
    await ask(child, { config: modelConfig(id, dir) });
  } catch (error) {
    await close();
    throw error;
  }
  return {
    transcribe: (samples, hint) => ask(child, { samples: samples.slice(), hint }),
    close,
    closed,
  };
};
