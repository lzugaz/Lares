import { type ChildProcess, spawn } from "node:child_process";
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { type RunDocker, runDocker } from "../docker-cli.js";
import { dockerDesktopControl } from "./restart.js";

const dir = mkdtempSync(path.join(tmpdir(), "standin-"));
const started: ChildProcess[] = [];
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
function standIn(name: string) {
  const file = path.join(dir, name);
  copyFileSync(process.execPath, file);
  const child = spawn(file, ["-e", "setTimeout(()=>{},600000)"], { stdio: "ignore" });
  started.push(child);
  return child;
}
function wslSleep(distro: string) {
  const child = spawn("wsl.exe", ["-d", distro, "--", "sleep", "600"], { stdio: "ignore" });
  started.push(child);
  return child;
}
afterAll(() => {
  for (const child of started) child.kill();
});

const commands: string[] = [];
let closing: ChildProcess[] = [];
/** Real tasklist and wsl; only `docker desktop stop` is played. */
const run: RunDocker = async (binary, args, options) => {
  const name = path.win32.basename(binary);
  if (name !== "tasklist.exe") commands.push(`${name} ${args.join(" ")}`);
  if (name === "docker.exe") {
    setTimeout(() => closing.forEach((child) => child.kill()), 5000);
    return { code: 0, stdout: "", stderr: "" };
  }
  const result = await runDocker(binary, args, options);
  if (name === "wsl.exe")
    console.log(args.join(" "), result.code, JSON.stringify(result.stdout), result.stderr);
  return result;
};
const control = dockerDesktopControl({
  env: process.env,
  run,
  launch: async () => {
    commands.push("launch");
    return "Docker Desktop";
  },
  sleep: wait,
});

describe.runIf(process.platform === "win32")("on real Windows with stand-ins", () => {
  it("sees Docker Desktop's processes by their names", async () => {
    expect(await control.running()).toBe(false);
    for (const name of ["Docker Desktop.exe", "com.docker.backend.exe", "com.docker.build.exe"]) {
      const child = standIn(name);
      await wait(1500);
      expect(await control.running()).toBe(true);
      child.kill();
      await wait(1500);
      expect(await control.running()).toBe(false);
    }
  });

  it("reads the running distributions", async () => {
    await runDocker("wsl.exe", ["--shutdown"], { cwd: dir, env: { SystemRoot: process.env.SystemRoot ?? "" }, timeoutMs: 60000 });
    console.log("nothing running", await control.onlyDockerInWsl());
    const own = wslSleep("docker-desktop");
    await wait(5000);
    expect(await control.onlyDockerInWsl()).toBe(true);
    const other = wslSleep("Ubuntu-probe");
    await wait(5000);
    expect(await control.onlyDockerInWsl()).toBe(false);
    const raw = await runDocker("wsl.exe", ["--list", "--running", "--quiet"], {
      cwd: dir,
      env: { SystemRoot: process.env.SystemRoot ?? "" },
      timeoutMs: 30000,
    });
    console.log("without WSL_UTF8", JSON.stringify(raw.stdout));
    own.kill();
    other.kill();
  });

  it("closes, shuts down, waits and starts in that order", async () => {
    await runDocker("wsl.exe", ["--shutdown"], { cwd: dir, env: { SystemRoot: process.env.SystemRoot ?? "" }, timeoutMs: 60000 });
    closing = [standIn("Docker Desktop.exe"), standIn("com.docker.backend.exe")];
    wslSleep("docker-desktop");
    await wait(5000);
    commands.length = 0;
    const result = await control.restart("C:\\x\\docker.exe", new AbortController().signal, {
      alone: true,
    });
    console.log(result, commands);
    expect(result).toBe("restarted");
    expect(commands[0]).toBe("docker.exe desktop stop");
    expect(commands.indexOf("wsl.exe --shutdown")).toBeGreaterThan(0);
    expect(commands.at(-1)).toBe("launch");
  });

  it("reads the free space of the drive", async () => {
    const free = await control.freeBytes();
    console.log("free bytes", free, process.env.LOCALAPPDATA);
    expect(free).toBeGreaterThan(1e9);
  });
});
