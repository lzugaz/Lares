/// <reference path="./sherpa-onnx-node.d.ts" />
import { availableParallelism } from "node:os";
import path from "node:path";
import { SPEECH_SAMPLE_RATE } from "./speech-audio.js";
import type { SpeechModelId } from "./speech-models.js";

/** A loaded model. `language` is a two-letter hint, empty to let the model decide. */
export type SpeechEngine = (samples: Float32Array, language: string) => Promise<string>;
export type LoadSpeechEngine = (id: SpeechModelId, dir: string) => Promise<SpeechEngine>;

const MAX_THREADS = 4;

/** sherpa-onnx (Apache-2.0) in this process; its native code is loaded only when first needed. */
export const loadSherpaEngine: LoadSpeechEngine = async (id, dir) => {
  const { default: sherpa } = await import("sherpa-onnx-node");
  const file = (name: string) => path.join(dir, name);
  const whisper = {
    encoder: file("small-encoder.int8.onnx"),
    decoder: file("small-decoder.int8.onnx"),
    task: "transcribe",
    language: "",
    tailPaddings: -1,
  };
  const modelConfig =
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
      : { whisper, tokens: file("small-tokens.txt") };
  const config = {
    featConfig: { sampleRate: SPEECH_SAMPLE_RATE, featureDim: 80 },
    modelConfig: { ...modelConfig, numThreads: Math.min(MAX_THREADS, availableParallelism()) },
  };
  const recognizer = await sherpa.OfflineRecognizer.createAsync(config);
  let language = "";
  return async (samples, hint) => {
    if (id === "whisper" && hint !== language) {
      language = hint;
      recognizer.setConfig({
        ...config,
        modelConfig: { ...config.modelConfig, whisper: { ...whisper, language } },
      });
    }
    const stream = recognizer.createStream();
    // Japanese or Chinese speech needs more tokens a second than the default 6 allows.
    if (id === "whisper") stream.setOption("max_tokens_per_second", "16");
    stream.acceptWaveform({ sampleRate: SPEECH_SAMPLE_RATE, samples });
    return (await recognizer.decodeAsync(stream)).text.trim();
  };
};
