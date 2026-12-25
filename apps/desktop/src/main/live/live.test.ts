import type { HostScreen, HostScreenScope } from "@lares/adapters/host-screen";
import { describe, expect, it } from "vitest";
import { liveOverlayUrl } from "./live-overlay.js";
import { liveHostScreen } from "./live-screen.js";
import { createTakeover, LIVE_INPUT_GRACE_MS, LIVE_RESUME_MS } from "./live-takeover.js";

function takeover() {
  let at = 0;
  const controls: string[] = [];
  const subject = createTakeover({ now: () => at, onControl: (control) => controls.push(control) });
  return { subject, controls, wait: (ms: number) => (at += ms) };
}

const still = { cursor: { x: 100, y: 100 }, idleSeconds: 30 };

describe("taking the computer back in Live", () => {
  it("pauses on a real pointer movement while the bot works, not on drift", () => {
    const { subject, controls } = takeover();
    subject.sample(still);
    subject.sample({ cursor: { x: 400, y: 100 }, idleSeconds: 30 });
    expect(subject.paused()).toBe(false);
    subject.setWorking(true);
    subject.sample(still);
    subject.sample({ cursor: { x: 105, y: 100 }, idleSeconds: 30 });
    expect(subject.paused()).toBe(false);
    subject.sample({ cursor: { x: 140, y: 100 }, idleSeconds: 30 });
    expect(subject.paused()).toBe(true);
    expect(controls).toEqual(["paused"]);
    subject.setWorking(true);
    expect(subject.paused()).toBe(false);
  });

  it("reads typing as theirs only when the bot has not just acted", async () => {
    const { subject, wait } = takeover();
    subject.setWorking(true);
    wait(LIVE_INPUT_GRACE_MS);
    await subject.during(async () => subject.sample({ ...still, idleSeconds: 0 }));
    subject.sample({ ...still, idleSeconds: 0 });
    expect(subject.paused()).toBe(false);
    wait(LIVE_INPUT_GRACE_MS);
    subject.sample({ ...still, idleSeconds: 0 });
    expect(subject.paused()).toBe(true);
  });

  it("pauses on one Escape and ends on two in a row", () => {
    const { subject, controls, wait } = takeover();
    subject.escape();
    wait(2_000);
    subject.escape();
    expect(controls).toEqual(["paused"]);
    wait(200);
    subject.escape();
    expect(controls).toEqual(["paused", "stop"]);
  });

  it("goes on once they have let go of the mouse, unless they pressed Escape", () => {
    const { subject, controls, wait } = takeover();
    const at = (x: number) => ({ cursor: { x, y: 100 }, idleSeconds: 3 });
    subject.setWorking(true);
    for (const x of [100, 400, 500]) subject.sample(at(x));
    subject.setWorking(false);
    subject.sample(at(600));
    wait(LIVE_RESUME_MS - 1);
    subject.sample(at(600));
    expect(controls).toEqual(["paused"]);
    wait(1);
    subject.sample(at(600));
    subject.sample(at(600));
    expect(controls).toEqual(["paused", "resumed"]);
    subject.setWorking(true);
    subject.escape();
    wait(LIVE_RESUME_MS * 2);
    subject.sample(at(600));
    expect(controls).toEqual(["paused", "resumed", "paused"]);
  });

  it("does not take the bot's own use of the pointer for theirs", async () => {
    const { subject } = takeover();
    const at = (x: number) => ({ cursor: { x, y: 100 }, idleSeconds: 30 });
    subject.setWorking(true);
    subject.sample(at(100));
    await subject.during(async () => subject.sample(at(500)), { hands: true });
    subject.sample(at(700));
    expect(subject.paused()).toBe(false);
    subject.sample(at(900));
    expect(subject.paused()).toBe(true);
  });

  /** A batch of three steps in the driver's hands; `step` asks to run the next one. */
  function batch() {
    const { subject, controls, wait } = takeover();
    let running: typeof subject | null = subject;
    let scope: HostScreenScope | undefined;
    const inner = {
      act: (given: HostScreenScope) => {
        scope = given;
        return new Promise(() => undefined);
      },
    } as unknown as HostScreen;
    const screen = liveHostScreen(
      inner,
      { current: () => running, sharesPointer: true, pressingEscape: (action) => action() },
      async () => undefined,
    );
    void screen.act({ botId: "bot", signal: new AbortController().signal }, "Notes", []);
    return {
      subject,
      controls,
      wait,
      step: () => scope?.guard?.({ kind: "wait", ms: 1 }),
      stop: () => (running = null),
    };
  }

  it("stops the bot's next action once they have taken over", () => {
    const { subject, step } = batch();
    expect(step).not.toThrow();
    subject.escape();
    expect(step).toThrow(/took back/);
  });

  it("runs nothing more of a batch once Live has stopped", () => {
    const { step, stop } = batch();
    stop();
    expect(step).toThrow(/took back/);
  });

  it("does not resume a batch they interrupted when the next request starts", () => {
    const { subject, step } = batch();
    subject.escape();
    subject.setWorking(true);
    expect(step).toThrow(/took back/);
  });

  it("stays paused while the bar only stops watching", () => {
    const { subject, step } = batch();
    subject.escape();
    subject.setWorking(false);
    expect(step).toThrow(/took back/);
  });

  it("reads a key pressed on their keyboard as theirs while the bot acts", async () => {
    const { subject, wait } = takeover();
    subject.setWorking(true);
    // Pressed to make the request, before the bot could act on it.
    subject.sample({ ...still, keyIdleSeconds: 0 });
    wait(LIVE_INPUT_GRACE_MS);
    await subject.during(async () => subject.sample({ ...still, idleSeconds: 0 }));
    expect(subject.paused()).toBe(false);
    wait(100);
    await subject.during(async () => subject.sample({ ...still, keyIdleSeconds: 0 }));
    expect(subject.paused()).toBe(true);
  });

  it("draws a bot's label as text, never as markup", () => {
    const url = liveOverlayUrl([{ x: 500, y: 500, label: "<img src=x>" }], {
      width: 1000,
      height: 800,
    });
    const page = decodeURIComponent(url);
    expect(page).not.toContain("<img");
    expect(page).toContain("&#60;img src=x&#62;");
  });
});
