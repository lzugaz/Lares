import type { DesktopLiveControl, ThreadSnapshot } from "@lares/contracts";
import { deferred } from "@lares/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LiveDeps } from "./live-engine";
import { createLiveEngine } from "./live-engine";
import { createLiveUtterance, LIVE_SETTLE_MS } from "./live-utterance";

afterEach(() => vi.useRealTimers());

const flush = () => vi.waitFor(() => undefined).then(() => new Promise(setImmediate));

function setup(
  options: {
    stopRun?: () => Promise<void>;
    startFails?: () => boolean;
    refused?: () => boolean;
  } = {},
) {
  const calls: string[] = [];
  let say: (text: string) => void = () => undefined;
  let hear: Parameters<LiveDeps["ears"]["subscribe"]>[0] = () => undefined;
  let listens = 0;
  let control: (next: DesktopLiveControl) => void = () => undefined;
  const note = async (call: string) => {
    calls.push(call);
  };
  const deps: LiveDeps = {
    botId: "bot",
    stopWords: ["stop"],
    begin: async () => (options.refused?.() ? { problem: "Not allowed" } : { deviceId: null }),
    share: { start: () => note("share"), frame: () => note("frame"), stop: () => note("unshare") },
    session: {
      start: async () => {
        if (options.startFails?.()) throw new Error("No session");
        return { sessionId: "s1" };
      },
      renew: async () => ({ active: true }),
      end: (id) => note(`end ${id}`),
    },
    thread: {
      send: async (text, nonce) => {
        calls.push(`send ${text} ${nonce.startsWith("live:s1:")}`);
        return { runId: "run" };
      },
      followUp: (text) => note(`followUp ${text}`),
      stop: async () => {
        await options.stopRun?.();
        calls.push("stopRun");
      },
      answer: (_approval, answer) => note(`answer ${answer}`),
    },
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
      onFrame: () => () => undefined,
      onControl: (listener) => {
        control = listener;
        return () => undefined;
      },
    },
    errorText: String,
  };
  const engine = createLiveEngine(deps);
  return {
    engine,
    calls,
    say: (text: string) => say(text),
    control: () => control,
    hear: (next: Parameters<typeof hear>[0]) => hear(next),
    listens: () => listens,
  };
}

const waiting = {
  run: { id: "run", status: "waiting_input" },
  messages: [
    {
      id: "m1",
      role: "bot",
      runId: "run",
      blocks: [
        {
          kind: "ask",
          text: "Use Mail on your computer?",
          status: "pending",
          approvalEffectId: "effect",
          actions: [
            { id: "allow", label: "Allow once" },
            { id: "deny", label: "Deny" },
          ],
        },
      ],
    },
  ],
} as unknown as ThreadSnapshot;

describe("a Live session in the bar", () => {
  it("never lets speech answer an approval, only a tap", async () => {
    const { engine, calls, say } = setup();
    await engine.start();
    say("send the note to Sam");
    await flush();
    engine.onThread(waiting);
    expect(engine.state().approval?.messageId).toBe("m1");
    say("yes approve it");
    await flush();
    expect(calls.filter((call) => !call.startsWith("working"))).toEqual([
      "share",
      "send send the note to Sam true",
    ]);
    await engine.answer("allow");
    expect(calls.at(-1)).toBe("answer allow");
  });

  it("goes back to listening once the chat drops the finished run", async () => {
    const { engine, say } = setup();
    await engine.start();
    say("what is on my screen");
    await flush();
    engine.onThread({
      run: null,
      messages: [
        { id: "m2", role: "bot", runId: "run", blocks: [{ kind: "text", text: "Your notes." }] },
      ],
    } as unknown as ThreadSnapshot);
    expect(engine.state()).toMatchObject({ phase: "listening", reply: "Your notes." });
  });

  it("revokes the grant before closing when the person says stop", async () => {
    const { engine, calls, say } = setup();
    await engine.start();
    say("Stop.");
    await flush();
    expect(calls).toEqual(["share", "end s1", "unshare", "close"]);
  });

  it("ends on the desktop's stop and pauses when the person takes over", async () => {
    const { engine, calls, control } = setup();
    await engine.start();
    control()("paused");
    expect(engine.state().phase).toBe("paused");
    control()("stop");
    await flush();
    expect(calls).toContain("end s1");
  });

  it("stops the run they took over from before the next request lets the bot act", async () => {
    const stopped = deferred<void>();
    const { engine, calls, say, control } = setup({ stopRun: () => stopped.promise });
    await engine.start();
    say("tidy my notes");
    await flush();
    control()("paused");
    calls.length = 0;

    say("open my calendar");
    await flush();
    // The computer stays theirs until the old run is gone.
    expect(calls).toEqual([]);
    // The chat drops the old run before the new one exists.
    engine.onThread({ run: { id: "run", status: "running" }, messages: [] } as never);
    engine.onThread({ run: null, messages: [] } as never);
    stopped.resolve();
    await flush();

    expect(calls).toEqual(["stopRun", "working true", "send open my calendar true"]);
    expect(engine.state().phase).toBe("working");
  });

  it("lets go of the screen and Esc when the session cannot start", async () => {
    const { engine, calls } = setup({ startFails: () => true });
    await engine.start();
    expect(calls).toEqual(["share", "release", "unshare"]);
    // The bar stays to say why, until the person closes it.
    expect(engine.state().problem).toBe("Error: No session");
    await engine.end();
    expect(calls.at(-1)).toBe("close");
  });

  it("listens again after one request could not be transcribed", async () => {
    const { engine, hear, listens } = setup();
    await engine.start();
    hear({ transcript: "", error: "Timed out", retryable: true });
    expect(engine.state().problem).toBe("Timed out");
    expect(listens()).toBe(2);
    hear({ transcript: "", error: "No microphone" });
    expect(listens()).toBe(2);
  });

  it("starts on a second try, leaving nothing of the first", async () => {
    let failing = true;
    const { engine, calls } = setup({ startFails: () => failing });
    await engine.start();
    expect(engine.state().phase).toBe("failed");
    failing = false;
    await engine.start();
    expect(engine.state()).toMatchObject({ phase: "listening", problem: "" });
    expect(calls).toEqual(["share", "release", "unshare", "share"]);
  });

  it("stops sharing the screen when the computer refuses, and can try again", async () => {
    let refused = true;
    const { engine, calls } = setup({ refused: () => refused });
    await engine.start();
    expect(calls).toEqual(["share", "release", "unshare"]);
    expect(engine.state()).toMatchObject({ phase: "failed", problem: "Not allowed" });
    refused = false;
    await engine.start();
    expect(engine.state().phase).toBe("listening");
  });

  it("starts on a request that holds still and sends the rest after", () => {
    vi.useFakeTimers();
    const sent: string[] = [];
    const utterance = createLiveUtterance((text, kind) => sent.push(`${kind}: ${text}`));
    utterance.interim("open my");
    vi.advanceTimersByTime(LIVE_SETTLE_MS);
    utterance.interim("open my notes");
    vi.advanceTimersByTime(LIVE_SETTLE_MS);
    utterance.final("Open my notes and find the list");
    utterance.final("close it");
    expect(sent).toEqual(["start: open my notes", "more: and find the list", "start: close it"]);
  });
});
