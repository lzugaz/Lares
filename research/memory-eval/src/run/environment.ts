import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

async function output(command: string, args: string[]): Promise<string | undefined> {
  try {
    return (await run(command, args, { timeout: 5000 })).stdout.trim();
  } catch {
    return undefined;
  }
}

/** Code version: commit, and whether the study or the selection code had local edits. */
export async function codeVersion(root: string) {
  const sha = await output("git", ["-C", root, "rev-parse", "HEAD"]);
  const dirty = await output("git", [
    "-C",
    root,
    "status",
    "--porcelain",
    "--",
    "research/memory-eval",
    "packages/adapters/src/memory",
    "packages/adapters/src/providers/decision",
  ]);
  return { gitSha: sha, dirty: Boolean(dirty), dirtyFiles: dirty ? dirty.split("\n") : [] };
}

/** What a reader needs to compare latency across machines. No host names or user names. */
export async function hardware() {
  const mac = os.platform() === "darwin";
  return {
    platform: os.platform(),
    release: os.release(),
    arch: os.arch(),
    cpu:
      (mac ? await output("sysctl", ["-n", "machdep.cpu.brand_string"]) : undefined) ??
      os.cpus()[0]?.model,
    cores: os.cpus().length,
    totalMemoryGB: Math.round((os.totalmem() / 1e9) * 10) / 10,
    model: mac ? await output("sysctl", ["-n", "hw.model"]) : undefined,
    gpu: mac
      ? undefined
      : await output("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader"]),
    node: process.version,
  };
}

export function packageVersions(root: string) {
  const read = (file: string) => {
    try {
      return (JSON.parse(readFileSync(path.join(root, file), "utf8")) as { version?: string })
        .version;
    } catch {
      return undefined;
    }
  };
  return { lares: read("package.json"), tsx: read("node_modules/tsx/package.json") };
}

/**
 * Peak resident memory of the processes serving the study (Ollama, Laya, the reranker), sampled
 * once a second with `ps`. A sampled peak can miss a short spike; it is a lower bound.
 */
export class MemorySampler {
  readonly peakMB: Record<string, number> = {};
  private timer?: NodeJS.Timeout;
  /** Which serving process a `ps` line is, judged by its executable and script, never its arguments. */
  static group(args: string): string | undefined {
    const [exe = "", script = ""] = args.split(/\s+/);
    if (/(^|\/)ollama$/.test(exe) || (/llama-server$/.test(exe) && /ollama/i.test(exe)))
      return "ollama";
    if (/(^|\/)laya-serve$/.test(exe) || /(^|\/)laya-serve$/.test(script)) return "laya";
    if (
      /rerank_server\.py$/.test(script) ||
      /text-embeddings-router$/.test(exe) ||
      /llama-server$/.test(exe)
    )
      return "reranker";
    return undefined;
  }

  start(): void {
    this.timer = setInterval(() => void this.sample(), 1000);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
  }

  private async sample(): Promise<void> {
    const listing = await output("ps", ["axo", "rss=,args="]);
    if (!listing) return;
    const totals: Record<string, number> = {};
    for (const line of listing.split("\n")) {
      const match = /^\s*(\d+)\s+(.*)$/.exec(line);
      if (!match) continue;
      const name = MemorySampler.group(match[2]!);
      if (name) totals[name] = (totals[name] ?? 0) + Number(match[1]) / 1024;
    }
    for (const [name, mb] of Object.entries(totals))
      this.peakMB[name] = Math.max(this.peakMB[name] ?? 0, Math.round(mb));
  }
}
