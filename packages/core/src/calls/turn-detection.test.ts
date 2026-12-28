import { describe, expect, it } from "vitest";
import {
  createNearVoiceActivity,
  createVoiceActivity,
  endOfTurnSilenceMs,
  withoutFalseStop,
} from "./turn-detection.js";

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

describe("createNearVoiceActivity", () => {
  it("does not take people talking further away for the person at the microphone", () => {
    const activity = createNearVoiceActivity();
    for (const level of [0.12, 0.06, 0.09, 0.05]) expect(activity.hear(level).speaking).toBe(true);
    for (const level of [0.03, 0.02, 0.035, 0.01, 0.03])
      expect(activity.hear(level).speaking).toBe(false);
  });

  it("starts a turn only near the loudness the person is known by", () => {
    expect(createNearVoiceActivity().hear(0.025).speaking).toBe(true);
    expect(createNearVoiceActivity(0.06).hear(0.025).speaking).toBe(false);
    expect(createNearVoiceActivity(0.06).hear(0.05).speaking).toBe(true);
  });

  it("is cut in on only by a voice that stands over the reply", () => {
    const activity = createNearVoiceActivity(0.1);
    for (const level of [0.2, 0.03, 0.2, 0.2, 0.2])
      expect(activity.hear(level, true).interrupts).toBe(false);
    expect(activity.hear(0.2, true).interrupts).toBe(true);
    // The reply's own sound is not taken for how loud the person is.
    expect(activity.hear(0.06).speaking).toBe(true);
  });

  const heard = (levels: number[]) => {
    const activity = createNearVoiceActivity();
    return levels.map((level) => activity.hear(level).speaking);
  };
  /** Syllables and the dips between them. */
  const talk = (level: number) => [level, level * 0.8, level * 0.7, level * 0.9];

  it("hears quiet speech on a microphone without gain in a quiet room", () => {
    for (const level of [0.003, 0.008, 0.015]) {
      const readings = heard([0.0003, 0.0004, ...talk(level), 0.0003, 0.0003]);
      expect(readings.slice(2, 6), String(level)).toEqual([true, true, true, true]);
      expect(readings.slice(-2)).toEqual([false, false]);
    }
  });

  it("hears someone already speaking from their first pause between words", () => {
    expect(heard([...talk(0.008), 0.0004, ...talk(0.008)]).slice(-4)).not.toContain(false);
  });

  it("does not take quieter talk behind the person for them", () => {
    const readings = heard([0.0005, ...talk(0.06), ...talk(0.012)]);
    expect(readings.slice(-4)).toEqual([false, false, false, false]);
  });

  it("starts nothing on a steady fan or on silence", () => {
    expect(heard(Array.from({ length: 50 }, () => 0.008)).slice(1)).not.toContain(true);
    expect(heard(Array.from({ length: 50 }, (_, index) => (index % 3) * 0.0003))).not.toContain(
      true,
    );
  });

  it("stops hearing a fan that was switched on", () => {
    const activity = createNearVoiceActivity();
    expect(activity.hear(0.03).speaking).toBe(true);
    expect(Array.from({ length: 40 }, () => activity.hear(0.03).speaking).at(-1)).toBe(false);
  });
});

describe("endOfTurnSilenceMs", () => {
  it("ends a finished sentence soonest and waits out an unfinished one", () => {
    expect(endOfTurnSilenceMs({ text: "What time is it?" })).toBe(550);
    expect(endOfTurnSilenceMs({ text: "book it for Friday and" })).toBe(1_200);
    expect(endOfTurnSilenceMs({ text: "book it", voicedMs: 2_000 })).toBe(750);
    expect(endOfTurnSilenceMs({ voicedMs: 200 })).toBe(950);
    expect(endOfTurnSilenceMs({ text: "open the…" })).toBe(1_200);
    expect(endOfTurnSilenceMs({ text: "open the..." })).toBe(1_200);
    expect(endOfTurnSilenceMs({ text: "open it", unsureMs: 700 })).toBe(700);
    expect(endOfTurnSilenceMs({ text: "Open it.", unsureMs: 700 })).toBe(550);
  });
});

describe("withoutFalseStop", () => {
  it("drops the full stop a transcriber puts on a sentence left unfinished", () => {
    expect(endOfTurnSilenceMs({ text: withoutFalseStop("Call the plumber and.") })).toBe(1_200);
    expect(endOfTurnSilenceMs({ text: withoutFalseStop("Call the plumber.") })).toBe(550);
  });
});
