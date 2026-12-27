import type { LiveCall, LiveCallEvent } from "@lares/adapter-kit";
import type { Actor, ProductEvent } from "@lares/contracts";
import { IsolationError } from "@lares/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createLiveCalls, endLiveCall, startLiveCall } from "./live-call.js";
import type { LiveCallChat, LiveCallSession } from "./live-call-session.js";
import { createLiveCallSession, LIVE_CALL_IDLE_MS } from "./live-call-session.js";

const actor = { userId: "owner", spaceId: "space" } as Actor;

/** Only the person's own bot is found, as the real query is filtered. */
function deps(ownerId: string) {
  const findFirst = vi.fn(async ({ where }: { where: { userId: string } }) =>
    where.userId === ownerId ? { name: "Ada", instructions: "", voiceId: "" } : null,
  );
  return { findFirst, deps: { prisma: { bot: { findFirst } } } as unknown as RouterDeps };
}

describe("live call ownership", () => {
  const provider = vi.fn();
  const calls = () => createLiveCalls(provider);

  it("refuses to start a call on a bot the person does not own", async () => {
    const { deps: router, findFirst } = deps("someone-else");

    await expect(
      startLiveCall(router, calls(), actor, { botId: "bot", callId: "c", offer: "sdp" }),
    ).rejects.toBeInstanceOf(IsolationError);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "bot", userId: "owner", spaceId: "space" }),
      }),
    );
    expect(provider).not.toHaveBeenCalled();
  });

  it("refuses to end another person's call", async () => {
    const live = calls();
    const close = vi.fn(async () => undefined);
    live.sessions.set("rtc_1", { userId: "someone-else", session: { close } as never });

    await expect(
      endLiveCall(deps("owner").deps, live, actor, { botId: "bot", ref: "rtc_1" }),
    ).rejects.toBeInstanceOf(IsolationError);
    expect(close).not.toHaveBeenCalled();
  });

  it("ends the person's own call", async () => {
    const live = calls();
    const close = vi.fn(async () => undefined);
    live.sessions.set("rtc_1", { userId: "owner", session: { close } as never });

    await endLiveCall(deps("owner").deps, live, actor, { botId: "bot", ref: "rtc_1" });

    expect(close).toHaveBeenCalled();
  });
});

describe("live call session", () => {
  let chat: {
    record: ReturnType<typeof vi.fn<LiveCallChat["record"]>>;
    handOff: ReturnType<typeof vi.fn<LiveCallChat["handOff"]>>;
    reply: ReturnType<typeof vi.fn<LiveCallChat["reply"]>>;
  };
  let call: LiveCall;
  let onClosed: ReturnType<typeof vi.fn<() => void>>;
  let session: LiveCallSession;

  beforeEach(() => {
    vi.useFakeTimers();
    chat = {
      record: vi.fn<LiveCallChat["record"]>(async () => undefined),
      handOff: vi.fn<LiveCallChat["handOff"]>(async () => ({ runId: "run" })),
      reply: vi.fn<LiveCallChat["reply"]>(async () => "You have two new messages."),
    };
    call = {
      ref: "rtc_1",
      answer: "sdp",
      instruct: vi.fn(),
      toolResult: vi.fn(),
      close: vi.fn(async () => undefined),
    };
    onClosed = vi.fn<() => void>();
    session = createLiveCallSession({ callId: "c", chat, onClosed });
    session.attach(call);
  });
  afterEach(async () => {
    await session.close();
    vi.useRealTimers();
  });

  const send = async (...events: LiveCallEvent[]) => {
    for (const event of events) session.onEvent(event);
    await vi.advanceTimersByTimeAsync(0);
  };
  const thread = async (event: Record<string, unknown>) => {
    session.onThreadEvent(event as unknown as ProductEvent);
    await vi.advanceTimersByTimeAsync(0);
  };
  const toolCall: LiveCallEvent = {
    type: "tool_call",
    callId: "t1",
    name: "ask_agent",
    arguments: JSON.stringify({ request: "check mail" }),
  };

  it("hands the caller's own words to the bot and speaks what it answers", async () => {
    await send({ type: "heard", text: "Check my mail" }, toolCall, {
      type: "turn_done",
      spoke: false,
    });

    expect(chat.handOff).toHaveBeenCalledWith("Check my mail");
    expect(call.toolResult).toHaveBeenCalledWith("t1", expect.any(String), true);
    expect(chat.record).not.toHaveBeenCalled();

    await thread({ type: "run.completed", runId: "run" });

    expect(chat.reply).toHaveBeenCalledWith("run");
    expect(call.instruct).toHaveBeenCalledWith(
      expect.stringContaining("You have two new messages."),
    );
  });

  it("keeps the words but starts nothing while something waits on screen", async () => {
    chat.handOff.mockResolvedValue("waiting");

    await send({ type: "heard", text: "Yes, approve it" }, toolCall, {
      type: "turn_done",
      spoke: true,
    });

    expect(chat.record).toHaveBeenCalledWith("user", "Yes, approve it");
    expect(call.toolResult).toHaveBeenCalledWith("t1", expect.stringContaining("screen"), true);
  });

  it("saves the talk, marks an interrupted line and skips the reading of a reply", async () => {
    await send(
      { type: "heard", text: "Hello" },
      { type: "turn_done", spoke: true },
      { type: "said", text: "Hi, how", report: false, interrupted: true },
      { type: "said", text: "Two new messages.", report: true, interrupted: false },
    );

    expect(chat.record.mock.calls).toEqual([
      ["user", "Hello"],
      ["bot", "Hi, how…"],
    ]);
  });

  it("closes a call nobody is talking on", async () => {
    await vi.advanceTimersByTimeAsync(LIVE_CALL_IDLE_MS);

    expect(call.close).toHaveBeenCalled();
    expect(onClosed).toHaveBeenCalledOnce();
  });

  it("is over once the connection drops", async () => {
    await send({ type: "heard", text: "Hello" }, { type: "closed", error: "gone" });

    expect(chat.record).toHaveBeenCalledWith("user", "Hello");
    expect(onClosed).toHaveBeenCalledOnce();
  });
});
