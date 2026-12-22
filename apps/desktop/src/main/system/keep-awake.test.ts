import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { flush } from "@lares/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createKeepAwake, readKeepAwake, writeKeepAwake } from "./keep-awake.js";

function setup() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const blocker = { start: vi.fn(() => 7), stop: vi.fn() };
  const open = vi.fn(
    async () =>
      new ReadableStream<Uint8Array>({
        start: (value) => {
          controller = value;
        },
      }),
  );
  // Never retries, so each test sees one stream.
  const sleep = () => new Promise<void>(() => undefined);
  const keepAwake = createKeepAwake({ blocker, open, sleep });
  const say = async (text: string) => {
    controller.enqueue(new TextEncoder().encode(text));
    await flush();
  };
  return { keepAwake, blocker, open, say, end: () => controller.close() };
}

describe("keep awake", () => {
  afterEach(() => vi.useRealTimers());

  it("holds off sleep only while a bot is working", async () => {
    const { keepAwake, blocker, say } = setup();
    keepAwake.setEnabled(true);
    await flush();
    await say("data: 0\n\n");
    expect(blocker.start).not.toHaveBeenCalled();
    await say("data: 1\n\ndata: 1\n\n");
    expect(blocker.start).toHaveBeenCalledExactlyOnceWith("prevent-app-suspension");
    await say("data: 0\n\n");
    expect(blocker.stop).toHaveBeenCalledExactlyOnceWith(7);
    keepAwake.setEnabled(false);
  });

  it("lets the computer sleep when the server goes away or the setting is turned off", async () => {
    const lost = setup();
    lost.keepAwake.setEnabled(true);
    await flush();
    await lost.say("data: 1\n\n");
    lost.end();
    await flush();
    expect(lost.blocker.stop).toHaveBeenCalledExactlyOnceWith(7);

    const off = setup();
    off.keepAwake.setEnabled(true);
    await flush();
    await off.say("data: 1\n\n");
    off.keepAwake.setEnabled(false);
    expect(off.blocker.stop).toHaveBeenCalledExactlyOnceWith(7);
  });

  it("is on until turned off", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "keep-awake-"));
    try {
      expect(await readKeepAwake(dir)).toBe(true);
      await writeKeepAwake(dir, false);
      expect(await readKeepAwake(dir)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
