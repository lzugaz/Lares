import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const lib = path.resolve(here, "../../../../../../infra/sandboxes/computer");

function find(...commands: string[]) {
  for (const command of commands) {
    try {
      return execFileSync("sh", ["-c", `command -v ${command}`], { encoding: "utf8" }).trim();
    } catch {
      // Not on this computer.
    }
  }
}

// The recorder runs on a Linux computer with a display server; elsewhere there is nothing to test.
const browser = find("chromium", "google-chrome", "/opt/pw-browsers/chromium");
const canRun = process.platform === "linux" && Boolean(browser && find("Xvfb") && find("python3"));

describe.skipIf(!canRun)("the meeting recorder against a fake meeting page", () => {
  const events: string[] = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fake");
    if (url.pathname === "/log") events.push(url.searchParams.get("event") ?? "");
    response.setHeader("content-type", "text/html");
    response.end(
      url.pathname === "/log" ? "" : readFileSync(path.join(here, "fake-meet.test-page.html")),
    );
  });
  let origin = "";
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
  });

  async function join(scenario: string, during?: (dir: string) => Promise<void>) {
    events.length = 0;
    const dir = await mkdtemp(path.join(tmpdir(), "meet-"));
    try {
      const bot = run(
        "python3",
        [
          "-I",
          path.join(here, "computer/meet_bot.py"),
          "--dir",
          dir,
          "--url",
          `${origin}/?case=${scenario}`,
          "--name",
          "Echo (Lares notes)",
          "--notice",
          "Echo is taking notes.",
          "--page",
          path.join(here, "computer/google_meet.js"),
          "--sound",
          path.join(here, "computer/meet_sound.js"),
          "--lib",
          lib,
          "--browser",
          browser!,
          "--browser-arg=--no-sandbox",
          "--chunk-seconds=2",
          "--admit-seconds=6",
          "--alone-seconds=3",
          "--page-seconds=5",
        ],
        { timeout: 60_000 },
      );
      await during?.(dir);
      await bot;
      const status = JSON.parse(await readFile(path.join(dir, "status.json"), "utf8"));
      const names = (await readdir(dir)).sort();
      const chunks = await Promise.all(
        names.filter((name) => name.endsWith(".wav")).map((name) => readFile(path.join(dir, name))),
      );
      return { status, names, chunks };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  it("joins as a named guest with no microphone, announces itself and records until the end", async () => {
    const { status, names, chunks } = await join("ended");
    expect(status).toMatchObject({ state: "ended", reason: "ended", chunks: chunks.length });
    expect(events).toEqual(["asked:Echo (Lares notes):denied", "chat:Echo is taking notes."]);
    expect(names).not.toContain("profile");
    // Past the 44-byte WAV header, 16-bit samples.
    const samples = chunks.flatMap((chunk) =>
      Array.from({ length: (chunk.length - 44) / 2 }, (_, i) => chunk.readInt16LE(44 + i * 2)),
    );
    expect(samples.length).toBeGreaterThan(16_000);
    expect(Math.max(...samples.map(Math.abs))).toBeGreaterThan(16_000);
  }, 60_000);

  it.each([
    ["waiting", "failed", "admission"],
    ["refused", "failed", "refused"],
    ["signin", "failed", "signin"],
    ["changed", "failed", "page"],
    ["removed", "ended", "removed"],
  ])(
    "gives up or stops on a %s meeting",
    async (scenario, state, reason) => {
      expect((await join(scenario)).status).toMatchObject({ state, reason });
    },
    60_000,
  );

  it("leaves when everyone else has gone", async () => {
    // Nobody else ever arrives, so it waits as long as it would to be admitted.
    expect((await join("alone")).status).toMatchObject({ state: "ended", reason: "alone" });
    expect(events).toContain("left");
  }, 60_000);

  it("leaves the call when asked", async () => {
    const { status } = await join("stay", async (dir) => {
      await vi.waitFor(() => expect(events.some((event) => event.startsWith("chat:"))).toBe(true), {
        timeout: 30_000,
        interval: 200,
      });
      await writeFile(path.join(dir, "stop"), "");
    });
    expect(status).toMatchObject({ state: "ended", reason: "asked" });
    expect(events).toContain("left");
  }, 60_000);
});
