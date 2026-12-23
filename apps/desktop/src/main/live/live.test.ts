import type { HostScreen, HostScreenScope } from "@lares/adapters/host-screen";
import { describe, expect, it } from "vitest";
import { liveOverlayUrl } from "./live-overlay.js";
import { liveHostScreen } from "./live-screen.js";
import { createTakeover, LIVE_INPUT_GRACE_MS } from "./live-takeover.js";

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

  it("stops the bot's next action once they have taken over", () => {
    let scope: HostScreenScope | undefined;
    const inner = {
      act: async (given: HostScreenScope) => {
        scope = given;
        return { completed: 0 };
      },
    } as unknown as HostScreen;
    let paused = false;
    const screen = liveHostScreen(
      inner,
      {
        paused: () => paused,
        during: (action) => action(),
        pressingEscape: (action) => action(),
      },
      async () => undefined,
    );
    void screen.act({ botId: "bot", signal: new AbortController().signal }, "Notes", []);
    expect(() => scope?.guard?.({ kind: "wait", ms: 1 })).not.toThrow();
    paused = true;
    expect(() => scope?.guard?.({ kind: "wait", ms: 1 })).toThrow(/took back/);
  });

  it("draws a bot's label as text, never as markup", () => {
    const url = liveOverlayUrl(
      { x: 500, y: 500, label: "<img src=x>" },
      { width: 1000, height: 800 },
    );
    const page = decodeURIComponent(url);
    expect(page).not.toContain("<img");
    expect(page).toContain("&#60;img src=x&#62;");
  });
});
