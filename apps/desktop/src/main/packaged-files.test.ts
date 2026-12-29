import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../..");
const { build } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
  build: { files: string[] };
};
/** The packages `build.files` leaves out of the app, read from the patterns themselves. */
const left = build.files.flatMap((pattern) => {
  const match = /^!\*\*\/node_modules\/((?:@[\w-]+\/)?(?:\{[^}]+\}|[\w.@-]+))\{,\/\*\*\}$/.exec(
    pattern,
  );
  const name = match?.[1];
  if (!name) return [];
  return name.startsWith("{") ? name.slice(1, -1).split(",") : [name];
});

// Loads what the app loads from node_modules, refusing anything the installed app will not have.
const PROBE = `
const { registerHooks, createRequire } = require("node:module");
const left = JSON.parse(process.env.LEFT_OUT);
const gone = (url) => left.some((name) => url.includes("/node_modules/" + name + "/"));
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "electron") return { url: "stub:electron", shortCircuit: true };
    const found = next(specifier, context);
    if (gone(found.url)) throw new Error("left out of the app, but loaded: " + found.url);
    return found;
  },
  load(url, context, next) {
    if (url !== "stub:electron") return next(url, context);
    const names = "app ipcMain ipcRenderer contextBridge session crashReporter net webContents BrowserWindow protocol powerMonitor screen autoUpdater dialog shell".split(" ");
    const source = "const any = () => new Proxy(function () {}, { get: (t, k) => k === 'then' ? undefined : k === 'prototype' ? t.prototype : k === Symbol.toPrimitive ? () => 'x' : any(), apply: any, construct: any });" +
      names.map((name) => "exports." + name + " = any();").join("");
    return { format: "commonjs", shortCircuit: true, source };
  },
});
const load = createRequire(process.cwd() + "/package.json");
for (const name of ["electron-updater", "playwright-core", "koffi"]) load(name);
import("@sentry/electron/main").then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
`;

describe("what the packaged app leaves out", () => {
  it("is nothing its own dependencies load", () => {
    expect(left).toContain("sentry");
    const run = spawnSync(process.execPath, ["-e", PROBE], {
      cwd: root,
      env: { ...process.env, LEFT_OUT: JSON.stringify(left) },
      encoding: "utf8",
    });
    expect(run.status, run.stderr).toBe(0);
  });
});
