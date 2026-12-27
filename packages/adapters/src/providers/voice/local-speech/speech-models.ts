import { createHash } from "node:crypto";
import { createWriteStream, statSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export type SpeechModelId = "parakeet" | "whisper";

interface SpeechModel {
  /** Hugging Face repository, maintained by the authors of sherpa-onnx. */
  repo: string;
  /** Pinned commit, so the files never change under a release. */
  revision: string;
  files: readonly { name: string; size: number; sha256: string }[];
}

/** Licences and attribution are in NOTICE. */
export const SPEECH_MODELS: Record<SpeechModelId, SpeechModel> = {
  // NVIDIA Parakeet TDT 0.6b v3, int8 (CC-BY-4.0). Its cost follows the length of the audio.
  parakeet: {
    repo: "csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8",
    revision: "1b9656b62082e659d631466eedad15e7fa75b2e0",
    files: [
      {
        name: "encoder.int8.onnx",
        size: 653312901,
        sha256: "75746d7d8c3c386eb12e4a853f97bc821c577f2635aba078777ed3466c5dfd2f",
      },
      {
        name: "decoder.int8.onnx",
        size: 11845274,
        sha256: "0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5",
      },
      {
        name: "joiner.int8.onnx",
        size: 6355277,
        sha256: "cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98",
      },
      {
        name: "tokens.txt",
        size: 93939,
        sha256: "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d",
      },
    ],
  },
  // Whisper small, int8 (MIT), for the languages Parakeet lacks.
  whisper: {
    repo: "csukuangfj/sherpa-onnx-whisper-small",
    revision: "8f3c18b358db4d1f2fc1eae49d75cd20989e4309",
    files: [
      {
        name: "small-encoder.int8.onnx",
        size: 112442483,
        sha256: "4cbe7b22fa9026b843b60a68640c747de05bafb1a11b57edc0e66c232d9f33a9",
      },
      {
        name: "small-decoder.int8.onnx",
        size: 262226114,
        sha256: "acad50b5c782696e91b55914cc5ab4f756f1532f76e22aa6fc615f39fb69a8ee",
      },
      {
        name: "small-tokens.txt",
        size: 816730,
        sha256: "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126",
      },
    ],
  },
};

export function speechModelDir(root: string, id: SpeechModelId): string {
  return path.join(root, `${id}-${SPEECH_MODELS[id].revision.slice(0, 12)}`);
}

const sizeOf = (file: string) => statSync(file, { throwIfNoEntry: false })?.size;

/** Whether every file is in place. Each was checked against its hash before it got its name. */
export async function hasSpeechModel(root: string, id: SpeechModelId): Promise<boolean> {
  const dir = speechModelDir(root, id);
  return SPEECH_MODELS[id].files.every((file) => sizeOf(path.join(dir, file.name)) === file.size);
}

/** Fetches the files that are missing. A file takes its name only once its hash matches. */
export async function downloadSpeechModel(
  root: string,
  id: SpeechModelId,
  signal: AbortSignal,
  fetcher: typeof globalThis.fetch = fetch,
  model: SpeechModel = SPEECH_MODELS[id],
): Promise<void> {
  const dir = path.join(root, `${id}-${model.revision.slice(0, 12)}`);
  await mkdir(dir, { recursive: true });
  for (const file of model.files) {
    const target = path.join(dir, file.name);
    if (sizeOf(target) === file.size) continue;
    const response = await fetcher(
      `https://huggingface.co/${model.repo}/resolve/${model.revision}/${file.name}`,
      { signal },
    );
    if (!response.ok || !response.body) {
      throw new Error(`The speech model download answered ${response.status}.`);
    }
    const part = `${target}.part`;
    const hash = createHash("sha256");
    const hashing = new Transform({
      transform(chunk, _encoding, done) {
        hash.update(chunk);
        done(null, chunk);
      },
    });
    try {
      await pipeline(
        Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
        hashing,
        createWriteStream(part),
        { signal },
      );
      if (hash.digest("hex") !== file.sha256) {
        throw new Error("The speech model download did not match its checksum.");
      }
      await rename(part, target);
    } finally {
      await rm(part, { force: true });
    }
  }
}
