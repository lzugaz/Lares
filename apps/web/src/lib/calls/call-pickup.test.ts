import { deferred } from "@lares/core/test-async";
import { afterEach, expect, it, vi } from "vitest";
import { pickUp } from "./call-pickup.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("stops ringing immediately on abort and releases a late microphone grant", async () => {
  vi.useFakeTimers();
  const stopTone = vi.fn();
  const close = vi.fn(async () => undefined);
  vi.stubGlobal(
    "AudioContext",
    class {
      currentTime = 0;
      sampleRate = 8_000;
      state = "running";
      destination = {};
      createBuffer(_channels: number, length: number) {
        const data = new Float32Array(length);
        return { getChannelData: () => data };
      }
      createBufferSource() {
        const source = {
          onended: () => undefined,
          connect: vi.fn(),
          start: vi.fn(),
          stop: () => {
            stopTone();
            source.onended();
          },
        };
        return source;
      }
      createGain() {
        return {
          gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
        };
      }
      close = close;
    },
  );
  const grant = deferred<MediaStream>();
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: () => grant.promise,
    },
  });
  const controller = new AbortController();
  const pending = pickUp(controller.signal);
  controller.abort();
  expect(stopTone).toHaveBeenCalledOnce();
  const stopTrack = vi.fn();
  grant.resolve({ getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream);
  await pending;
  expect(stopTrack).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});
