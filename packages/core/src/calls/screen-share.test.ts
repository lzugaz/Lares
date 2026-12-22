import { describe, expect, it } from "vitest";
import {
  createFrameThrottle,
  fitScreenFrame,
  frameSignature,
  signatureChange,
} from "./screen-share-frames.js";
import { screenShareGate } from "./screen-share-gate.js";
import { createScreenFrameHold } from "./screen-share-hold.js";

const picture = (value: number, width = 48, height = 48) =>
  frameSignature(new Uint8Array(width * height * 4).fill(value), width, height);

describe("frame difference", () => {
  it("sees no change in an identical picture and a large one in a different picture", () => {
    expect(signatureChange(picture(40), picture(40))).toBe(0);
    expect(signatureChange(picture(0), picture(255))).toBeGreaterThan(0.9);
  });

  it("ignores a one-pixel blink but sees a window opening", () => {
    const width = 96;
    const base = new Uint8Array(width * width * 4).fill(200);
    const blink = base.slice();
    blink[0] = 0;
    const opened = base.slice();
    for (let y = 0; y < 48; y += 1) for (let x = 0; x < 48; x += 1) opened[(y * width + x) * 4] = 0;
    const baseSignature = frameSignature(base, width, width);
    expect(signatureChange(baseSignature, frameSignature(blink, width, width))).toBeLessThan(0.002);
    expect(signatureChange(baseSignature, frameSignature(opened, width, width))).toBeGreaterThan(
      0.05,
    );
  });
});

describe("frame throttle", () => {
  it("sends the first frame, then only changes no closer than the interval", () => {
    const throttle = createFrameThrottle();
    expect(throttle.shouldSend(picture(10), 0)).toBe(true);
    expect(throttle.shouldSend(picture(250), 500)).toBe(false);
    expect(throttle.shouldSend(picture(10), 2_500)).toBe(false);
    expect(throttle.shouldSend(picture(250), 4_500)).toBe(true);
  });

  it("lets slow drift add up against the last frame sent", () => {
    const throttle = createFrameThrottle({ threshold: 0.02 });
    expect(throttle.shouldSend(picture(100), 0)).toBe(true);
    expect(throttle.shouldSend(picture(103), 3_000)).toBe(false);
    expect(throttle.shouldSend(picture(106), 6_000)).toBe(true);
  });

  it("sends a still screen again now and then so the server's copy stays fresh", () => {
    const throttle = createFrameThrottle();
    expect(throttle.shouldSend(picture(10), 0)).toBe(true);
    expect(throttle.shouldSend(picture(10), 29_000)).toBe(false);
    expect(throttle.shouldSend(picture(10), 30_000)).toBe(true);
  });

  it("starts over after a reset", () => {
    const throttle = createFrameThrottle();
    throttle.shouldSend(picture(10), 0);
    throttle.reset();
    expect(throttle.shouldSend(picture(10), 1)).toBe(true);
  });
});

describe("frame size", () => {
  it("scales the long edge down and never up", () => {
    expect(fitScreenFrame(2560, 1440)).toEqual({ width: 1280, height: 720 });
    expect(fitScreenFrame(800, 600)).toEqual({ width: 800, height: 600 });
  });
});

describe("screen share gate", () => {
  it("refuses a model that cannot see images", () => {
    expect(
      screenShareGate({ acceptsImages: false, privacyMode: false, servedLocally: true }),
    ).toEqual({
      ok: false,
      reason: "no_vision",
    });
  });

  it("refuses a hosted model in privacy mode and allows a local one", () => {
    expect(
      screenShareGate({ acceptsImages: true, privacyMode: true, servedLocally: false }),
    ).toEqual({
      ok: false,
      reason: "privacy_hosted",
    });
    expect(
      screenShareGate({ acceptsImages: true, privacyMode: true, servedLocally: true }),
    ).toEqual({ ok: true });
    expect(
      screenShareGate({ acceptsImages: true, privacyMode: false, servedLocally: false }),
    ).toEqual({ ok: true });
  });
});

describe("frame hold", () => {
  it("keeps the newest three, ages frames out, and clears on stop", () => {
    let now = 0;
    const hold = createScreenFrameHold({ now: () => now });
    expect(hold.add("a", Uint8Array.of(0))).toBe(false);
    hold.begin("a");
    for (let n = 1; n <= 5; n += 1) hold.add("a", Uint8Array.of(n));
    expect(hold.latest("a").map((frame) => frame.data[0])).toEqual([3, 4, 5]);
    expect(hold.latest("a", 1).map((frame) => frame.data[0])).toEqual([5]);
    expect(hold.latest("b")).toEqual([]);
    now = 61_000;
    expect(hold.latest("a")).toEqual([]);
    hold.add("a", Uint8Array.of(9));
    hold.clear("a");
    expect(hold.latest("a")).toEqual([]);
    expect(hold.add("a", Uint8Array.of(1))).toBe(false);
  });
});
