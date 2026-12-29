import { describe, expect, it, vi } from "vitest";
import { newBytes } from "./docker-layers.js";
import { makeRoom, stopWhenFull } from "./docker-space.js";

const APP = "ghcr.io/lzugaz/lares/app";
const COMPUTER = "ghcr.io/lzugaz/lares/computer";
const GIB = 1024 ** 3;

/** `base` is in every release; `code` and `computer` differ between them unless shared. */
function registry(layers: Record<string, [diff: string, size: number][]>) {
  return (args: string[]) => {
    const reference = args.find((arg) => arg.startsWith("ghcr.io"))!;
    const image = layers[reference.split("@")[0]!.replace(/:v[\d.]+$/, "")]!;
    if (args.includes("--format"))
      return JSON.stringify({ rootfs: { diff_ids: image.map(([diff]) => diff) } });
    return reference.includes("@")
      ? JSON.stringify({ layers: image.map(([, size]) => ({ size })) })
      : JSON.stringify({
          manifests: [
            { digest: "sha256:arm", platform: { os: "linux", architecture: "arm64" } },
            { digest: "sha256:amd", platform: { os: "linux", architecture: "amd64" } },
          ],
        });
  };
}

/** A Docker holding v0.1.17 and the running v0.1.18, asked for v0.1.19. */
function store(input: {
  free: number;
  here?: string[][];
  remote?: ReturnType<typeof registry>;
  older?: boolean;
}) {
  const removed: string[] = [];
  const calls: string[] = [];
  const run = () =>
    makeRoom({
      images: [`${APP}:v0.1.19`, `${COMPUTER}:v0.1.19`, "postgres:16"],
      tag: "v0.1.19",
      freeBytes: async () => input.free,
      docker: async (args) => {
        const reply = (stdout = "", code = 0) => ({ code, stdout, stderr: "" });
        const command = args.join(" ");
        const last = args.at(-1)!;
        calls.push(command);
        if (args[0] === "buildx") return input.remote ? reply(input.remote(args)) : reply("", 1);
        if (args[0] === "version") return reply("amd64\n");
        if (command.includes("RootFS"))
          return reply((input.here ?? []).map((layers) => JSON.stringify(layers)).join("\n"));
        if (command.startsWith("image inspect")) return reply("", last === "postgres:16" ? 0 : 1);
        if (command.startsWith("image ls --all")) return reply("sha256:a\n");
        if (command.startsWith("image ls")) {
          const ours = args[2] === APP || args[2] === COMPUTER;
          return reply(!ours || input.older === false ? "" : "v0.1.17\nv0.1.18\n");
        }
        if (command.startsWith("image rm")) {
          removed.push(last);
          return reply();
        }
        // The running release is the only image a container uses.
        if (command.includes("ancestor=")) return reply(last.endsWith("v0.1.18") ? "abc" : "");
        return reply();
      },
    });
  return { run, removed, calls };
}

const SMALL_UPDATE = registry({
  [APP]: [
    ["base", 200e6],
    ["code", 80e6],
  ],
  [COMPUTER]: [
    ["base", 200e6],
    ["tools", 500e6],
  ],
});
const NOTHING_SHARED = registry({
  [APP]: [["new-app", 445e6]],
  [COMPUTER]: [["new-computer", 686e6]],
});

describe("Making room before a release is pulled", () => {
  it("lets a small update through on 3 GB free, counting only the new layers", async () => {
    const { run, removed } = store({
      free: 3 * GIB,
      here: [
        ["base", "old-code"],
        ["base", "tools"],
      ],
      remote: SMALL_UPDATE,
    });
    expect(await run()).toBeNull();
    expect(removed).toEqual([]);
  });

  it("refuses 5 GB free when nothing is shared, after removing what nothing uses", async () => {
    const { run, removed } = store({ free: 5 * GIB, here: [["old"]], remote: NOTHING_SHARED });
    const needed = 445e6 * 6 + 686e6 * 4 + 2.5 * GIB;
    expect(await run()).toEqual({ needed, available: 5 * GIB });
    expect(removed).toEqual([`${APP}:v0.1.17`, `${COMPUTER}:v0.1.17`]);
  });

  it("tries an update when the registry says nothing and 4 GB is free", async () => {
    expect(await store({ free: 4 * GIB }).run()).toBeNull();
    expect(await store({ free: 3 * GIB }).run()).toEqual({
      needed: 4 * GIB,
      available: 3 * GIB,
    });
  });

  it("asks a first setup for the whole table when the registry says nothing", async () => {
    const short = await store({ free: 5 * GIB, older: false }).run();
    expect(short?.needed).toBe(3.8e9 + 2.7e9 + 2.5 * GIB);
  });

  it("falls back when the registry answers in another shape", async () => {
    expect(await store({ free: 4 * GIB, remote: () => "<html>" }).run()).toBeNull();
    expect(await store({ free: 4 * GIB, remote: () => "{}" }).run()).toBeNull();
  });

  it("counts a layer once, and only unpacking for one already downloaded on another stack", async () => {
    const docker = async (args: string[]) => {
      const reply = (stdout: string) => ({ code: 0, stdout, stderr: "" });
      if (args[0] === "buildx") return reply(SMALL_UPDATE(args));
      if (args[0] === "version") return reply("amd64");
      return reply(args.includes("--all") ? "sha256:a" : JSON.stringify(["other", "code"]));
    };
    const { bytes } = await newBytes([`${APP}:v0.1.19`, `${COMPUTER}:v0.1.19`], docker);
    // base once (app factor), code unpacked again, tools.
    expect(bytes).toBe(200e6 * 6 + 80e6 * 5 + 500e6 * 4);
  });
});

describe("A drive that fills up during the download", () => {
  it("cancels the download while there is still some room", async () => {
    vi.useFakeTimers();
    let free = 2.1 * GIB;
    const running = stopWhenFull(
      async () => free,
      new AbortController().signal,
      (signal) =>
        new Promise<string>((resolve) =>
          signal.addEventListener("abort", () => resolve("cancelled")),
        ),
    );
    await vi.advanceTimersByTimeAsync(30_000);
    free = 1.9 * GIB;
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(running).resolves.toEqual({ result: "cancelled", full: true });
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });
});
