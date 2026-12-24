import { describe, expect, it } from "vitest";
import { createVoiceActivity, endOfTurnSilenceMs } from "./turn-detection.js";

const readings = (activity: ReturnType<typeof createVoiceActivity>, level: number, n: number) =>
  Array.from({ length: n }, () => activity.hear(level)).at(-1)!;

describe("createVoiceActivity", () => {
  it("hears a quiet microphone in a quiet room", () => {
    const activity = createVoiceActivity();
    readings(activity, 0.002, 10);
    expect(activity.hear(0.025).speaking).toBe(true);
  });

  it("follows a noisy room so its hum does not hold a turn open", () => {
    const activity = createVoiceActivity();
    readings(activity, 0.01, 10);
    expect(readings(activity, 0.014, 60).speaking).toBe(false);
    expect(activity.hear(0.08).speaking).toBe(true);
  });

  it("cuts a playing reply off only for a sustained, clear voice", () => {
    const activity = createVoiceActivity();
    expect(activity.hear(0.2, true).interrupts).toBe(false);
    expect(activity.hear(0.001, true).interrupts).toBe(false);
    // What echo cancellation leaves of the reply stays under the bar.
    for (let index = 0; index < 20; index += 1) {
      expect(activity.hear(0.03, true).interrupts).toBe(false);
    }
    const heard = Array.from({ length: 4 }, () => activity.hear(0.2, true).interrupts);
    expect(heard).toEqual([false, false, false, true]);
  });

  it("lets a caller with a quiet microphone cut in once their level is known", () => {
    const cutsIn = (callerLevel?: number) => {
      const activity = createVoiceActivity(callerLevel);
      return Array.from({ length: 4 }, () => activity.hear(0.04, true).interrupts).at(-1);
    };
    expect(cutsIn()).toBe(false);
    expect(cutsIn(0.05)).toBe(true);
  });
});

describe("endOfTurnSilenceMs", () => {
  it("ends a finished sentence soonest and waits out an unfinished one", () => {
    expect(endOfTurnSilenceMs({ text: "What time is it?" })).toBe(550);
    expect(endOfTurnSilenceMs({ text: "book it for Friday and" })).toBe(1_200);
    expect(endOfTurnSilenceMs({ text: "book it", voicedMs: 2_000 })).toBe(750);
    expect(endOfTurnSilenceMs({ voicedMs: 200 })).toBe(950);
  });
});
