import type { DesktopLiveControl, ScreenHelperEvent, ScreenHelperInput } from "@lares/contracts";
import { describe, expect, it } from "vitest";
import { createScreenHelperSession } from "../screen-helper/screen-helper-session";
import type { LiveDeps } from "./live-engine";
import { createLiveEngine } from "./live-engine";

const settled = () => new Promise(setImmediate);

function setup(options: { events?: ScreenHelperEvent[]; refused?: () => boolean } = {}) {
  const calls: string[] = [];
  const inputs: ScreenHelperInput[] = [];
  let say: (text: string) => void = () => undefined;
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
    answer: async (askId, allow) => calls.push(`answer ${askId} ${allow}`),
    errorText: String,
  });
  const engine = createLiveEngine({
    helper,
    stopWords: ["stop"],
    begin: async () => (options.refused?.() ? { problem: "Not allowed" } : { deviceId: "pc" }),
    ears: {
      interim: true,
      listen: ({ onFinal }) => {
        say = onFinal;
        listens += 1;
      },
      subscribe: (listener) => {
        hear = listener;
        return () => undefined;
      },
      stop: () => undefined,
    },
    voice: { ready: false, speaking: () => false, say: () => undefined, stop: () => undefined },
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
    expect(engine.state()).toEqual({ phase: "failed", problem: "Not allowed" });
    expect(calls).toEqual(["release"]);
    refused = false;
    await engine.start();
    expect(engine.state()).toEqual({ phase: "listening", problem: "" });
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
});
