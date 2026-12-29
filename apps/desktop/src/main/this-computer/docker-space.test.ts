import { describe, expect, it, vi } from "vitest";
import { makeRoom, stopWhenFull } from "./docker-space.js";

const APP = "ghcr.io/lzugaz/lares/app";
const COMPUTER = "ghcr.io/lzugaz/lares/computer";

/** A Docker holding v0.1.17 and the running v0.1.18, asked for v0.1.19. */
function store(free: number) {
  const removed: string[] = [];
  const run = () =>
    makeRoom({
      images: [`${APP}:v0.1.19`, `${COMPUTER}:v0.1.19`, "postgres:16"],
      tag: "v0.1.19",
      freeBytes: async () => free,
      docker: async (args) => {
        const reply = (stdout = "", code = 0) => ({ code, stdout, stderr: "" });
        const command = args.join(" ");
        const last = args.at(-1)!;
        if (command.startsWith("image inspect")) return reply("", last === "postgres:16" ? 0 : 1);
        if (command.startsWith("image ls"))
          return reply(args[2] === APP ? "v0.1.17\nv0.1.18\n" : "");
        if (command.startsWith("image rm")) {
          removed.push(last);
          return reply();
        }
        // The running release is the only image a container uses.
        if (command.includes("ancestor=")) return reply(last.endsWith("v0.1.18") ? "abc" : "");
        return reply();
      },
    });
  return { run, removed };
}

describe("Making room before a release is pulled", () => {
  it("removes nothing while there is room", async () => {
    const { run, removed } = store(20e9);
    expect(await run()).toBeNull();
    expect(removed).toEqual([]);
  });

  it("removes the older release nothing uses, and still says what the drive is short of", async () => {
    const { run, removed } = store(6e9);
    expect(await run()).toEqual({ needed: 7.5e9, available: 6e9 });
    expect(removed).toEqual([`${APP}:v0.1.17`]);
  });
});

describe("A drive that fills up during the download", () => {
  it("cancels the download while there is still some room", async () => {
    vi.useFakeTimers();
    let free = 5e9;
    const running = stopWhenFull(
      async () => free,
      new AbortController().signal,
      (signal) =>
        new Promise<string>((resolve) =>
          signal.addEventListener("abort", () => resolve("cancelled")),
        ),
    );
    await vi.advanceTimersByTimeAsync(30_000);
    free = 0.5e9;
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(running).resolves.toEqual({ result: "cancelled", full: true });
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });
});
