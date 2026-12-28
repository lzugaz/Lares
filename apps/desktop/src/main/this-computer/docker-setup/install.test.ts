import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { DesktopDockerSetupState } from "@lares/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DockerSetupDeps } from "./install.js";
import { DockerSetup, installOutcome, installPlan, NEEDED_FREE_BYTES } from "./install.js";
import type { DockerHost } from "./windows.js";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "docker-setup-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const installer = (body = "installer", headers: Record<string, string> = {}) =>
  new Response(body, { headers: { "content-length": "9", ...headers } });

function setup(overrides: Partial<DockerSetupDeps> = {}, host: Partial<DockerHost> = {}) {
  const states: DesktopDockerSetupState[] = [];
  const ran: Array<{ args: string; elevate: boolean; contents: string }> = [];
  const requests: Array<{ url: string; redirect: string }> = [];
  const docker = new DockerSetup({
    offered: true,
    directory: path.join(root, "download"),
    arch: "x64",
    fetch: async (url, init) => {
      requests.push({ url, redirect: init.redirect });
      return installer();
    },
    host: {
      freeBytes: async () => NEEDED_FREE_BYTES,
      installerRunning: async () => false,
      virtualizationOff: async () => false,
      wslReady: async () => true,
      runInstaller: async ({ file, args, elevate, onLine }) => {
        ran.push({ args, elevate, contents: await readFile(file, "utf8") });
        onLine("trusted");
        onLine("started");
        return { code: 0, stdout: "trusted\r\nstarted\r\nexit 0\r\n" };
      },
      ...host,
    },
    onState: (state) => states.push(state),
    ...overrides,
  });
  const ended = async () => {
    await vi.waitFor(() =>
      expect(["idle", "installed", "restart", "failed"]).toContain(docker.state().phase),
    );
    return docker.state();
  };
  return { docker, states, ran, requests, ended };
}

describe("setting up Docker", () => {
  it("downloads from Docker alone, runs it for this person, and removes the file", async () => {
    const run = setup();
    run.docker.start();
    run.docker.start();
    expect((await run.ended()).phase).toBe("installed");
    expect(run.requests).toEqual([
      {
        url: "https://desktop.docker.com/win/main/amd64/Docker%20Desktop%20Installer.exe",
        redirect: "error",
      },
    ]);
    expect(run.ran).toEqual([
      { args: "install --user --quiet", elevate: false, contents: "installer" },
    ]);
    await expect(stat(path.join(root, "download"))).rejects.toThrow();
  });

  it("does nothing where it is not offered", () => {
    const run = setup({ offered: false });
    expect(run.docker.start().phase).toBe("unavailable");
    expect(run.requests).toEqual([]);
  });

  it.each([
    ["installer already running", {}, { installerRunning: async () => true }, "already being"],
    ["virtualization off", {}, { virtualizationOff: async () => true }, "Virtualization"],
    ["a full disk", {}, { freeBytes: async () => 1e9 }, "disk space"],
    [
      "no internet",
      {
        fetch: async () => {
          throw new TypeError("net::ERR_INTERNET_DISCONNECTED");
        },
      },
      {},
      "internet",
    ],
    ["a cut download", { fetch: async () => installer("half") }, {}, "internet"],
    [
      "another signer",
      {},
      { runInstaller: async () => ({ code: 0, stdout: "untrusted\n" }) },
      "not signed by Docker",
    ],
    [
      "a declined prompt",
      {},
      { runInstaller: async () => ({ code: 0, stdout: "trusted\ndeclined\n" }) },
      "permission",
    ],
    [
      "a failed installer",
      {},
      { runInstaller: async () => ({ code: 0, stdout: "trusted\nstarted\nexit 1\n" }) },
      "did not finish",
    ],
  ] as const)("says one thing about %s and keeps no file", async (_case, deps, host, words) => {
    const run = setup(deps, host);
    run.docker.start();
    const end = await run.ended();
    expect(end.phase).toBe("failed");
    expect(end.message).toContain(words);
    await expect(stat(path.join(root, "download"))).rejects.toThrow();
  });

  it("cancels a download, but never a running installer", async () => {
    const stuck = setup({
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          if (init.signal.aborted) reject(init.signal.reason);
          init.signal.addEventListener("abort", () => reject(init.signal.reason));
        }),
    });
    stuck.docker.start();
    stuck.docker.cancel();
    expect((await stuck.ended()).phase).toBe("idle");
    expect(stuck.ran).toEqual([]);

    let aborted: boolean | undefined;
    const installing = setup(
      {},
      {
        runInstaller: async ({ signal, onLine }) => {
          onLine("trusted");
          installing.docker.cancel();
          aborted = signal.aborted;
          return { code: 0, stdout: "trusted\nstarted\nexit 0\n" };
        },
      },
    );
    installing.docker.start();
    expect((await installing.ended()).phase).toBe("installed");
    expect(aborted).toBe(false);
  });

  it("asks for Windows permission only where WSL has to be added", () => {
    expect(installPlan(false)).toEqual({ args: "install --quiet", elevate: true });
    expect(installPlan(true).elevate).toBe(false);
    for (const plan of [installPlan(true), installPlan(false)])
      expect(plan.args).not.toContain("accept-license");
  });

  it.each([
    ["exit 0", true, "installed"],
    ["exit 0", false, "restart"],
    ["exit 3010", true, "restart"],
    ["exit 1641", true, "restart"],
    ["exit 1", true, "failed"],
    ["blocked", true, "failed"],
    ["", true, "failed"],
  ] as const)("reads %j with WSL %s as %s", (line, wsl, outcome) => {
    expect(installOutcome(`trusted\r\n${line}\r\n`, wsl)).toBe(outcome);
  });
});
