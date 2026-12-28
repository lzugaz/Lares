import { Worker } from "node:worker_threads";
import type { StartMenuEntry } from "@lares/adapters/installed-apps";

const READ_TIMEOUT_MS = 30_000;

// The app's build bundles the worker beside main.js; tests run it from source.
const WORKER = import.meta.url.endsWith(".ts") ? "./start-menu.worker.ts" : "./start-menu.js";

export function readStartMenu(): Promise<StartMenuEntry[]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(WORKER, import.meta.url));
    const timer = setTimeout(() => {
      reject(new Error("The Start menu took too long to read."));
      void worker.terminate();
    }, READ_TIMEOUT_MS);
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", () => {
      clearTimeout(timer);
      reject(new Error("The Start menu could not be read."));
    });
  });
}
