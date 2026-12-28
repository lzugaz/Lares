import type { DesktopLiveControl, ScreenHelperEvent, ScreenHelperInput } from "@lares/contracts";
import { describe, expect, it } from "vitest";
import { createScreenHelperSession } from "../screen-helper/screen-helper-session";
import type { LiveDeps } from "./live-engine";
import { createLiveEngine } from "./live-engine";

const settled = () => new Promise(setImmediate);

const WORDS = {
  onIt: "On it.",
  oneMoment: "One moment.",
  done: "Done.",
  sent: "Sent.",
  approval: "This needs you.",
  failed: "I couldn't.",
};

function setup(
  options: { events?: ScreenHelperEvent[]; refused?: () => boolean; speaks?: boolean } = {},
) {
  const spoken: string[] = [];
  let play: (playing: boolean) => void = () => undefined;
  let voiceOver: (() => void) | undefined;
  const calls: string[] = [];
  const prepared: (string | null)[] = [];
  const inputs: ScreenHelperInput[] = [];
  let say: (text: string) => void = () => undefined;
  let gap: (text: string) => number = () => 0;
  let hear: Parameters<LiveDeps["ears"]["subscribe"]>[0] = () => undefined;
  let listens = 0;
  let control: (next: DesktopLiveControl) => void = () => undefined;
  const signals: AbortSignal[] = [];
  const helper = createScreenHelperSession({
    async run(input, signal) {
      inputs.push(input);
      calls.push(`run ${input.text} on ${input.deviceId}`);
      signals.push(signal);
      return (async function* (): AsyncGenerator<ScreenHelperEvent> {
        yield* options.events ?? [{ type: "done" }];
        // An unfinished request goes on until it is answered or stopped.
        if (options.events) await new Promise(() => undefined);
      })();
    },
    prepare: async ({ deviceId }) => prepared.push(deviceId),
    answer: async (askId, allow) => calls.push(`answer ${askId} ${allow}`),
    errorText: String,
  });
  const engine = createLiveEngine({
    helper,
    stopWords: ["stop"],
    begin: async () =>
      options.refused?.() ? { problem: "Not allowed", deaf: false } : { deviceId: "pc" },
    ears: {
      interim: true,
      listen: ({ onFinal, onVoice, endpointMs }) => {
        gap = endpointMs;
        say = onFinal;
        voiceOver = onVoice;
        listens += 1;
      },
      subscribe: (listener) => {
        hear = listener;
        return () => undefined;
      },
      playbackStarted: (onVoice) => {
        voiceOver = onVoice;
      },
      playbackEnded: () => {
        voiceOver = undefined;
      },
      stop: () => undefined,
    },
    voice: {
      ready: options.speaks ?? false,
      speaking: () => false,
      say: (line) => spoken.push(line),
      stop: () => spoken.push("(quiet)"),
      subscribe: (listener) => {
        play = listener;
        return () => undefined;
      },
      words: WORDS,
    },
    desktop: {
      working: (active) => calls.push(`working ${active}`),
      release: () => calls.push("release"),
      close: () => calls.push("close"),
      onControl: (listener) => {
        control = listener;
        return () => undefined;
      },
    },
    errorText: String,
  });
  return {
    engine,
    helper,
    calls,
    inputs,
    signals,
    prepared,
    gap: (text: string) => gap(text),
    spoken,
    play: (playing: boolean) => play(playing),
    voiceOver: () => voiceOver?.(),
    say: (text: string) => say(text),
    control: (next: DesktopLiveControl) => control(next),
    hear: (next: Parameters<typeof hear>[0]) => hear(next),
    listens: () => listens,
  };
}

const ASK: ScreenHelperEvent = {
  type: "ask",
  askId: "a1",
  steps: [{ kind: "click", app: "Mail", detail: "Send" }],
};

describe("a Live session in the bar", () => {
  it("does what was said on this computer and listens on", async () => {
    const { engine, calls, say, listens } = setup();
    await engine.start();
    say("open a new tab");
    await settled();
    expect(calls).toEqual(["working true", "run open a new tab on pc", "working false"]);
    expect(engine.state().phase).toBe("listening");
    expect(listens()).toBe(2);
  });

  it("has the model ready when it starts and again after each request", async () => {
    const { engine, prepared, say } = setup();
    await engine.start();
    expect(prepared).toEqual(["pc"]);
    say("open a new tab");
    await settled();
    expect(prepared).toEqual(["pc", "pc"]);
  });

  it("waits less after a finished sentence and longer after an unfinished one", async () => {
    const { engine, gap } = setup();
    await engine.start();
    expect(gap("Turn it down.")).toBeLessThan(gap("turn it down"));
    expect(gap("turn it down and")).toBeGreaterThan(gap("turn it down"));
  });

  it("never lets speech answer what waits for a tap", async () => {
    const { engine, helper, calls, say } = setup({ events: [ASK] });
    await engine.start();
    say("send the note to Sam");
    await settled();
    // The person's own tap on the bar must not read as taking the computer back.
    expect(calls.at(-1)).toBe("working false");
    say("yes approve it");
    await settled();
    expect(helper.state().ask?.askId).toBe("a1");
    expect(calls.filter((call) => call.startsWith("run"))).toHaveLength(1);
    await helper.answer(true);
    expect(calls.at(-1)).toBe("answer a1 true");
  });

  it("stops the work when the person takes the computer back", async () => {
    const { engine, signals, say, control } = setup({
      events: [{ type: "step", step: { kind: "look", app: "Mail" } }],
    });
    await engine.start();
    say("tidy up my inbox");
    await settled();
    control("paused");
    expect(signals[0]!.aborted).toBe(true);
    expect(engine.state().phase).toBe("paused");
  });

  it("ends when stop is all that is said", async () => {
    const { engine, calls, say } = setup();
    await engine.start();
    say("Stop.");
    expect(calls).toEqual(["close"]);
    expect(engine.state().phase).toBe("ended");
  });

  it("says why it could not start, and starts on the next try", async () => {
    let refused = true;
    const { engine, calls } = setup({ refused: () => refused });
    await engine.start();
    expect(engine.state()).toEqual({ phase: "failed", problem: "Not allowed", deaf: false });
    expect(calls).toEqual(["release"]);
    refused = false;
    await engine.start();
    expect(engine.state()).toEqual({ phase: "listening", problem: "", deaf: false });
  });

  it("listens again after an attempt that was lost", async () => {
    const { engine, hear, listens } = setup();
    await engine.start();
    hear({ transcript: "", error: "Speech is not ready yet.", retryable: true });
    expect(listens()).toBe(2);
    expect(engine.state().problem).toBe("Speech is not ready yet.");
  });

  it("starts on the opening words while the rest is still being said", async () => {
    const { engine, calls, say, hear } = setup();
    await engine.start();
    hear({ transcript: "open up youtube" });
    expect(calls).toEqual([]);
    hear({ transcript: "open up youtube and click" });
    hear({ transcript: "open up youtube and click on the first" });
    say("Open up YouTube and click on the first video");
    await settled();
    expect(calls.filter((call) => call.startsWith("run"))).toEqual([
      "run open up youtube on pc",
      "run click on the first video on pc",
    ]);
  });

  it("goes on with what it was doing once the person rests", async () => {
    const { engine, helper, inputs, say, control } = setup({
      events: [{ type: "step", step: { kind: "look", app: "Mail" } }],
    });
    await engine.start();
    say("tidy up my inbox");
    await settled();
    control("paused");
    expect(helper.state().status).toBe("paused");
    control("resumed");
    await settled();
    expect(helper.state().status).toBe("working");
    expect(inputs.at(-1)).toMatchObject({
      text: "tidy up my inbox",
      continuing: true,
      earlier: [{ asked: "tidy up my inbox", did: [{ kind: "look", app: "Mail" }], stopped: true }],
    });
    // A correction keeps what was under way, so "the other one" means something.
    say("no, only the newsletters");
    await settled();
    expect(inputs.at(-1)).toMatchObject({ text: "no, only the newsletters" });
    expect(inputs.at(-1)!.earlier).toHaveLength(2);
  });

  it("answers at once and says each finished sentence while it still works", async () => {
    const { engine, spoken, say } = setup({
      speaks: true,
      events: [
        { type: "text", text: "The first shop asks" },
        { type: "text", text: "The first shop asks 40 dollars. Checking the" },
        { type: "text", text: "The first shop asks 40 dollars. Checking the second" },
        { type: "step", step: { kind: "look", app: "Chrome" } },
        { type: "text", text: "The second is cheaper." },
        { type: "done", text: "The second is cheaper." },
      ],
    });
    await engine.start();
    say("compare the price of this board in two shops");
    expect(spoken).toEqual(["(quiet)", "On it."]);
    await settled();
    expect(spoken.slice(2)).toEqual([
      "The first shop asks 40 dollars.",
      "Checking the second",
      "The second is cheaper.",
    ]);
  });

  it("stays quiet about a plain command that is done at once", async () => {
    const { engine, spoken, say } = setup({ speaks: true });
    await engine.start();
    say("open a new tab");
    await settled();
    expect(spoken).toEqual(["(quiet)"]);
  });

  it("goes quiet the moment the person talks over it", async () => {
    const { engine, spoken, voiceOver, play, listens } = setup({ speaks: true });
    await engine.start();
    voiceOver();
    expect(spoken).toEqual([]);
    play(true);
    voiceOver();
    expect(spoken).toEqual(["(quiet)"]);
    expect(listens()).toBe(1);
    play(false);
    voiceOver();
    expect(spoken).toEqual(["(quiet)"]);
  });

  it("keeps a long task going through a word that asks for nothing", async () => {
    const { engine, calls, say } = setup({
      events: [
        { type: "text", text: "The first shop asks 40 dollars." },
        { type: "step", step: { kind: "look", app: "Chrome" } },
      ],
    });
    await engine.start();
    say("compare the price of this board in two shops");
    await settled();
    say("Okay.");
    await settled();
    expect(calls.filter((call) => call.startsWith("run"))).toHaveLength(1);
  });

  it("keeps what a long task found out when the person pauses it", async () => {
    const { engine, inputs, say, control } = setup({
      events: [
        { type: "text", text: "The first shop asks 40 dollars." },
        { type: "step", step: { kind: "look", app: "Chrome" } },
      ],
    });
    await engine.start();
    say("compare the price of this board in two shops");
    await settled();
    control("paused");
    control("resumed");
    await settled();
    expect(inputs.at(-1)!.earlier![0]!.answered).toBe("The first shop asks 40 dollars.");
  });
});
