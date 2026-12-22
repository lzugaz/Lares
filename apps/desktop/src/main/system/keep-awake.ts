import path from "node:path";
import { bestEffort } from "@lares/logging";
import { readPrivateFile, writePrivateFile } from "../setup/setup-store.js";

const KEEP_AWAKE_FILE = "keep-awake.json";
const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;
/** The server speaks at least every 25s, so this long without a word is a lost connection. */
const SILENCE_MS = 70_000;

/**
 * On by default: it holds only while a bot is working, never keeps the display on, and leaves lid
 * close and Sleep to the system.
 */
export async function readKeepAwake(dir: string): Promise<boolean> {
  const raw = await readPrivateFile(path.join(dir, KEEP_AWAKE_FILE), 1024);
  if (!raw) return true;
  try {
    return JSON.parse(raw)?.enabled !== false;
  } catch {
    return true;
  }
}

export async function writeKeepAwake(dir: string, enabled: boolean): Promise<void> {
  await writePrivateFile(path.join(dir, KEEP_AWAKE_FILE), `${JSON.stringify({ enabled })}\n`);
}

/** The parts of Electron's `powerSaveBlocker` this needs. */
interface SleepBlocker {
  start(type: "prevent-app-suspension"): number;
  stop(id: number): unknown;
}

/**
 * Holds off idle sleep while the server says a bot is working. `open` is the server's stream of
 * that, or null while there is no local server to ask. A lost stream lets the computer sleep.
 */
export function createKeepAwake(deps: {
  blocker: SleepBlocker;
  open: (signal: AbortSignal) => Promise<ReadableStream<Uint8Array> | null>;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
}) {
  let held: number | undefined;
  let following: AbortController | undefined;

  function hold(working: boolean) {
    if (working && held === undefined) held = deps.blocker.start("prevent-app-suspension");
    if (!working && held !== undefined) {
      deps.blocker.stop(held);
      held = undefined;
    }
  }

  async function read(body: ReadableStream<Uint8Array>, lost: AbortController) {
    const reader = body.getReader();
    const cancel = () => void bestEffort("close the activity stream", reader.cancel());
    lost.signal.addEventListener("abort", cancel, { once: true });
    const decoder = new TextDecoder();
    let buffered = "";
    let silence = setTimeout(() => lost.abort(), SILENCE_MS);
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done || lost.signal.aborted) return;
        clearTimeout(silence);
        silence = setTimeout(() => lost.abort(), SILENCE_MS);
        buffered += decoder.decode(value, { stream: true });
        const lines = buffered.split("\n");
        buffered = lines.pop() ?? "";
        for (const line of lines) {
          if (line.startsWith("data:")) hold(line.slice(5).trim() === "1");
        }
      }
    } finally {
      clearTimeout(silence);
      lost.signal.removeEventListener("abort", cancel);
      cancel();
    }
  }

  async function follow(signal: AbortSignal) {
    let retryMs = FIRST_RETRY_MS;
    while (!signal.aborted) {
      const lost = new AbortController();
      const stop = () => lost.abort();
      signal.addEventListener("abort", stop, { once: true });
      // A stopped or restarting server fails here; the next turn tries again.
      await bestEffort(
        "follow bot activity",
        (async () => {
          const body = await deps.open(lost.signal);
          if (!body) return;
          retryMs = FIRST_RETRY_MS;
          await read(body, lost);
        })(),
      );
      signal.removeEventListener("abort", stop);
      lost.abort();
      hold(false);
      await deps.sleep(retryMs, signal);
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    }
  }

  return {
    setEnabled(enabled: boolean) {
      if (enabled === Boolean(following)) return;
      following?.abort();
      following = undefined;
      hold(false);
      if (!enabled) return;
      following = new AbortController();
      void follow(following.signal);
    },
  };
}
