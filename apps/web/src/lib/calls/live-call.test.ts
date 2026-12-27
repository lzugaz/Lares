// @vitest-environment jsdom
import { deferred } from "@lares/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LiveCallPlatform } from "./live-call";
import { LIVE_IDLE_HANG_UP_MS, openLiveCall } from "./live-call";

function fakes({ microphoneFails = false } = {}) {
  const track = { enabled: true, stop: vi.fn() };
  const channel = { onclose: null as null | (() => void) };
  const peer = {
    connectionState: "new",
    onconnectionstatechange: null as null | (() => void),
    ontrack: null as null | ((event: { streams: unknown[] }) => void),
    addTrack: vi.fn(),
    createDataChannel: vi.fn(() => channel),
    createOffer: vi.fn(async () => ({ type: "offer", sdp: "offer-sdp" })),
    setLocalDescription: vi.fn(async () => undefined),
    setRemoteDescription: vi.fn(async () => undefined),
    close: vi.fn(),
  };
  const platform: LiveCallPlatform = {
    microphone: async () => {
      if (microphoneFails) throw new Error("Permission denied");
      return { getTracks: () => [track], getAudioTracks: () => [track] } as never;
    },
    peer: () => peer as never,
    player: () => ({ play: async () => undefined }) as never,
    meter: () => ({ level: () => 0, close: vi.fn() }),
  };
  return { platform, peer, channel, track };
}

function open(
  platform: LiveCallPlatform,
  opened: Promise<{ answer: string; ref: string }> = Promise.resolve({
    answer: "answer-sdp",
    ref: "rtc_1",
  }),
) {
  const options = {
    channel: "events",
    platform,
    start: vi.fn(() => opened),
    end: vi.fn(async () => undefined),
    onSpeaking: vi.fn(),
    onIdle: vi.fn(),
    onDropped: vi.fn(),
    isWorking: () => false,
  };
  return { options, link: openLiveCall(options) };
}

describe("live call connection", () => {
  afterEach(() => vi.useRealTimers());

  it("connects with the server's answer and ends the call when closed", async () => {
    const { platform, peer, track } = fakes();
    const { options, link } = open(platform);
    link.setMuted(true);
    await link.ready;

    expect(options.start).toHaveBeenCalledWith("offer-sdp");
    expect(peer.setRemoteDescription).toHaveBeenCalledWith({ type: "answer", sdp: "answer-sdp" });
    expect(track.enabled).toBe(false);

    await link.close();
    await link.close();

    expect(track.stop).toHaveBeenCalled();
    expect(options.end).toHaveBeenCalledExactlyOnceWith("rtc_1");
  });

  it("ends a call that was hung up while it was still opening", async () => {
    const { platform, peer } = fakes();
    const answered = deferred<{ answer: string; ref: string }>();
    const { options, link } = open(platform, answered.promise);
    await vi.waitFor(() => expect(options.start).toHaveBeenCalled());

    const closed = link.close();
    answered.resolve({ answer: "answer-sdp", ref: "rtc_1" });
    await closed;
    await link.ready;

    expect(options.end).toHaveBeenCalledExactlyOnceWith("rtc_1");
    expect(peer.setRemoteDescription).not.toHaveBeenCalled();
  });

  it("reports a dropped connection once and lets go of the microphone", async () => {
    const { platform, peer, track } = fakes();
    const { options, link } = open(platform);
    await link.ready;

    peer.connectionState = "failed";
    peer.onconnectionstatechange?.();
    peer.onconnectionstatechange?.();

    expect(options.onDropped).toHaveBeenCalledOnce();
    expect(track.stop).toHaveBeenCalled();
    expect(options.end).toHaveBeenCalledOnce();
  });

  it("rejects when the microphone is refused, without opening a paid call", async () => {
    const { platform } = fakes({ microphoneFails: true });
    const { options, link } = open(platform);

    await expect(link.ready).rejects.toThrow("Permission denied");
    expect(options.start).not.toHaveBeenCalled();
  });

  it("hangs up after a long silence", async () => {
    vi.useFakeTimers();
    const { platform, peer } = fakes();
    const { options, link } = open(platform);
    await link.ready;
    peer.ontrack?.({ streams: [{}] });

    await vi.advanceTimersByTimeAsync(LIVE_IDLE_HANG_UP_MS + 200);

    expect(options.onIdle).toHaveBeenCalledOnce();
    await link.close();
  });
});
