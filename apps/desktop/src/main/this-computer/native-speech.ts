import { bestEffort } from "@lares/logging/best-effort";
// Bot voice on a Mac: Kokoro-82M on the CPU, served by Kokoro-FastAPI in its own VM of the
// computer runtime and published on loopback only. The same image and digest as the Compose
// stack; the model is part of the image, so nothing else is fetched. Transcription runs the
// same way, in a VM of its own, below.
import type { HelperVm } from "./native-vm.js";

export const KOKORO_CONTAINER = "lares-kokoro";
export const KOKORO_IMAGE =
  "ghcr.io/remsky/kokoro-fastapi-cpu:v0.10.0@sha256:f54c5960c2b9387f6349080a9944f8bc7e8cdb98a4ef9238cb0b0f9ff9795f44";

export const KOKORO_VM: HelperVm = {
  name: "kokoro",
  container: KOKORO_CONTAINER,
  image: KOKORO_IMAGE,
  containerPort: 8880,
  // Long sentences take it past 2 GB.
  memory: "3g",
  download: "Downloading the Kokoro voice (about 1 GB, once).",
  failure: "The Kokoro voice could not be started",
};

export const WHISPER_CONTAINER = "lares-whisper";
/** Speaches 0.8.3 (MIT) on the CPU: the same image and digest as the Compose stack. */
export const WHISPER_IMAGE =
  "ghcr.io/speaches-ai/speaches:0.8.3-cpu@sha256:21e3df06d842fb7802ab470dd77c25f0e8c0d22950e8d8c6ae886e851af53ef8";

/** The file the API writes in the models folder once every speech model is downloaded. */
export const SPEECH_MODELS_DIRECTORY = "speech-models";
export const SPEECH_MODELS_READY = "ready";

/**
 * compat-shim(after v0.23.0): the transcriber of earlier releases. It runs only where it already
 * exists and only until the API's own models are downloaded; then it is removed.
 *
 * Whisper small, which the server downloads when the API first asks
 * (about 500 MB, kept in the VM while it exists), so the VM needs a route out only for that.
 * The API asks for the model, and downloads it when the server lacks it.
 */
export const WHISPER_VM: HelperVm = {
  name: "whisper",
  container: WHISPER_CONTAINER,
  image: WHISPER_IMAGE,
  containerPort: 8000,
  memory: "2g",
  env: {
    ENABLE_UI: "false",
    WHISPER__TTL: "-1",
    WHISPER__COMPUTE_TYPE: "int8",
  },
  download: null,
  failure: "The Whisper transcriber could not be started",
};

/** Its model and image are the old download; a failure leaves them for the next start. */
export async function removePreviousTranscriber(run: (args: string[]) => Promise<unknown>) {
  for (const args of [
    ["stop", "--time", "10", WHISPER_VM.container],
    ["rm", WHISPER_VM.container],
    ["image", "rm", WHISPER_VM.image],
  ]) {
    await bestEffort("remove the previous transcriber", run(args));
  }
}
