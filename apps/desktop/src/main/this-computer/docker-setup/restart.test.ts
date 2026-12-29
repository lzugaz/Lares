import { describe, expect, it } from "vitest";
import type { RunDocker } from "../docker-cli.js";
import { dockerDesktopControl } from "./restart.js";

const BINARY = "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe";
const ok = { code: 0, stdout: "", stderr: "" };
const DOCKER_TASK = '"Docker Desktop.exe","4120","Console","1","300,000 K"\r\n';
const OTHER_TASK = '"com.docker.service","900","Services","0","9,000 K"\r\n';
/** What an older `wsl.exe` prints: UTF-16 with a BOM, read as UTF-8. */
const utf16 = (text: string) => Buffer.from(`\uFEFF${text}`, "utf16le").toString("utf8");

interface World {
  /** Whether Docker Desktop has processes. */
  docker?: boolean;
  /** Whether `docker desktop stop` closes it. */
  stops?: boolean;
  /** `wsl --list --running --quiet` answers, one per question; the last one stays. */
  wsl?: { code?: number; stdout?: string }[];
  shutdownCode?: number;
  log?: string;
  launched?: string | null;
  env?: NodeJS.ProcessEnv;
}

function world(input: World = {}) {
  const commands: string[] = [];
  let docker = input.docker ?? true;
  const lists = [...(input.wsl ?? [{ stdout: "docker-desktop\r\n" }, {}])];
  const run: RunDocker = async (binary, args) => {
    const name = binary.split("\\").at(-1)!;
    const command = `${name} ${args.join(" ")}`;
    if (name === "tasklist.exe") return { ...ok, stdout: OTHER_TASK + (docker ? DOCKER_TASK : "") };
    commands.push(command);
    if (command === "docker.exe desktop stop") {
      if (input.stops === false) return { ...ok, code: 1 };
      docker = false;
    }
    if (command === "wsl.exe --shutdown") return { ...ok, code: input.shutdownCode ?? 0 };
    if (name === "wsl.exe") return { ...ok, ...(lists.length > 1 ? lists.shift() : lists[0]) };
    return ok;
  };
  const control = dockerDesktopControl({
    env: input.env ?? { LOCALAPPDATA: "C:\\Users\\example\\AppData\\Local" },
    run,
    launch: async () => {
      commands.push("launch");
      return input.launched === undefined ? "Docker Desktop" : input.launched;
    },
    sleep: async () => undefined,
    readLog: async () => input.log ?? "",
  });
  const restart = (alone = false) =>
    control.restart(BINARY, new AbortController().signal, { alone });
  return { control, commands, restart };
}

describe("Restarting a stuck Docker Desktop", () => {
  it("closes Docker, shuts WSL down, waits for it to empty and only then starts Docker", async () => {
    const { commands, restart } = world({
      wsl: [{ stdout: "docker-desktop\r\n" }, { stdout: "\r\n" }],
    });
    expect(await restart()).toBe("restarted");
    expect(commands).toEqual([
      "docker.exe desktop stop",
      "wsl.exe --shutdown",
      "wsl.exe --list --running --quiet",
      "wsl.exe --list --running --quiet",
      "launch",
    ]);
  });

  it("leaves WSL alone while Docker Desktop will not close", async () => {
    const { commands, restart } = world({ stops: false });
    expect(await restart()).toBe("still-running");
    expect(commands).toEqual(["docker.exe desktop stop"]);
  });

  it.each([
    ["the shutdown fails", { shutdownCode: 1 }],
    ["WSL stops answering", { wsl: [{ code: 124 }] }],
    ["something keeps running", { wsl: [{ stdout: "docker-desktop\n" }] }],
  ])("does not start Docker when %s", async (_name, input) => {
    const { commands, restart } = world(input);
    expect(await restart()).toBe("wsl-stuck");
    expect(commands).not.toContain("launch");
  });

  it("says when Docker Desktop cannot be started again", async () => {
    expect(await world({ wsl: [{}], launched: null }).restart()).toBe("not-started");
  });

  it("never shuts WSL down by itself once another distribution runs", async () => {
    const { commands, restart } = world({ wsl: [{ stdout: "docker-desktop\nUbuntu\n" }] });
    expect(await restart(true)).toBe("wsl-in-use");
    expect(commands).toEqual([
      "docker.exe desktop stop",
      "wsl.exe --list --running --quiet",
      "launch",
    ]);
  });

  it.each([
    ["nothing runs", { stdout: "" }, true],
    ["only Docker's run", { stdout: "docker-desktop\r\ndocker-desktop-data\r\n" }, true],
    ["only Docker's run, in UTF-16", { stdout: utf16("docker-desktop\r\n") }, true],
    ["another runs", { stdout: "docker-desktop\r\nUbuntu\r\n" }, false],
    ["another runs, in UTF-16", { stdout: utf16("Ubuntu-24.04\r\n") }, false],
    ["WSL prints a sentence", { stdout: "There are no running distributions.\n" }, false],
    ["WSL does not answer", { code: 124 }, false],
    ["WSL answers with an error", { code: 1, stdout: "" }, false],
  ])("may act alone when %s: %o", async (_name, list, allowed) => {
    expect(await world({ wsl: [list] }).control.onlyDockerInWsl()).toBe(allowed);
  });

  it("counts Docker's own processes, not its Windows service", async () => {
    expect(await world().control.running()).toBe(true);
    expect(await world({ docker: false }).control.running()).toBe(false);
  });

  const busy =
    "[2026-03-04T10:00:00.000000000Z][com.docker.backend.exe][W] starting engine\n" +
    "[2026-03-04T10:00:05.123456789Z][com.docker.backend.exe][E] wsl-bootstrap: device /dev/sdd is not usable: device or resource busy\n";
  it.each([
    ["a busy disk just now", busy, "2026-03-04T09:58:00Z", true],
    ["one from before this start", busy, "2026-03-04T11:00:00Z", false],
    ["no time on it", "device or resource busy", "2026-03-04T09:58:00Z", false],
    ["another failure", "[2026-03-04T10:00:00Z] engine stopped", "2026-03-04T09:58:00Z", false],
    ["no log", "", "2026-03-04T09:58:00Z", false],
  ])("reads Docker's log for %s", async (_name, log, since, expected) => {
    expect(await world({ log }).control.diskBusySince(Date.parse(since))).toBe(expected);
  });
});
