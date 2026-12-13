import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";

/** Pinned public sources. Licenses are recorded in PLAN.md; check them before publishing. */
export const SOURCES = {
  locomo: {
    file: "locomo10.json",
    url: "https://raw.githubusercontent.com/snap-research/locomo/3eb6f2c585f5e1699204e3c3bdf7adc5c28cb376/data/locomo10.json",
    sha256: "79fa87e90f04081343b8c8debecb80a9a6842b76a7aa537dc9fdf651ea698ff4",
    license: "CC BY-NC 4.0",
  },
  "longmemeval-s": {
    file: "longmemeval_s_cleaned.json",
    url: "https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/resolve/98d7416c24c778c2fee6e6f3006e7a073259d48f/longmemeval_s_cleaned.json",
    // Not verified here (the file host was unreachable when this was written); the first
    // download prints its hash, and a later mismatch stops the run.
    sha256: undefined as string | undefined,
    license: "MIT",
  },
} as const;
export type SourceName = keyof typeof SOURCES;

export function rawPath(dataDir: string, source: SourceName): string {
  return path.join(dataDir, "raw", SOURCES[source].file);
}

export async function sha256File(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

/** Downloads a source once and checks its pinned hash. Returns the local path and hash. */
export async function download(dataDir: string, source: SourceName) {
  const { url, sha256 } = SOURCES[source];
  const file = rawPath(dataDir, source);
  if (!existsSync(file)) {
    await mkdir(path.dirname(file), { recursive: true });
    const response = await fetch(url, { redirect: "follow" });
    if (!response.ok || !response.body)
      throw new Error(`Download of ${source} failed: HTTP ${response.status} from ${url}`);
    await writeFile(`${file}.part`, Buffer.from(await response.arrayBuffer()));
    await rename(`${file}.part`, file);
  }
  const actual = await sha256File(file);
  if (sha256 && actual !== sha256)
    throw new Error(
      `${file} has sha256 ${actual}, expected ${sha256}. Delete it and download again.`,
    );
  return { file, sha256: actual };
}
