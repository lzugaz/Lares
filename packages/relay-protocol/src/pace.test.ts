import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { paced } from "./pace.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("sends a large upload in order without passing the relay's budget", async () => {
  const sent: Array<{ at: number; id: number; length: number }> = [];
  const wire = paced((bytes) => sent.push({ at: Date.now(), id: bytes[0]!, length: bytes.length }));
  for (let id = 0; id < 100; id += 1) wire.send(new Uint8Array(1024 * 1024).fill(id));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(sent.map((message) => message.id)).toEqual(Array.from({ length: 100 }, (_, i) => i));
  for (const from of sent) {
    const window = sent.filter((other) => other.at >= from.at && other.at < from.at + 10_000);
    const bytes = window.reduce((sum, message) => sum + message.length, 0);
    expect(bytes).toBeLessThan(32 * 1024 * 1024);
  }
});
