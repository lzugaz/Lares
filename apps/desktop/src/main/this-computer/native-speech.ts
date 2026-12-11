// Bot voice on a Mac: Kokoro-82M on the CPU, served by Kokoro-FastAPI in its own VM of the
// computer runtime and published on loopback only. The same image and digest as the Compose
// stack; the model is part of the image, so nothing else is fetched.
import type { HelperVm } from "./native-vm.js";

export const KOKORO_CONTAINER = "lares-kokoro";
export const KOKORO_IMAGE =
  "ghcr.io/remsky/kokoro-fastapi-cpu:v0.10.0@sha256:f54c5960c2b9387f6349080a9944f8bc7e8cdb98a4ef9238cb0b0f9ff9795f44";

export const KOKORO_VM: HelperVm = {
  name: "kokoro",
  container: KOKORO_CONTAINER,
  image: KOKORO_IMAGE,
  containerPort: 8880,
  memory: "2g",
  download: "Downloading the Kokoro voice (about 1 GB, once).",
  failure: "The Kokoro voice could not be started",
};
