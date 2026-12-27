import type { LiveCall, LiveCallEvent } from "@lares/adapter-kit";
import type { ProductEvent } from "@lares/contracts";
import { bestEffort, getLogger } from "@lares/logging";
import {
  LIVE_CALL_FAILED_INSTRUCTION,
  LIVE_CALL_NEEDS_SCREEN_INSTRUCTION,
  LIVE_CALL_REFUSED_OUTPUT,
  LIVE_CALL_STARTED_OUTPUT,
  LIVE_CALL_WAITING_OUTPUT,
  liveCallFarewellInstruction,
  liveCallOpeningInstruction,
  liveCallResultInstruction,
} from "./live-call.prompt.js";

/** Nobody has said anything for this long, so the call was left running. */
export const LIVE_CALL_IDLE_MS = 3 * 60_000;
/** Quiet is expected while the bot works, up to this long. */
const LIVE_CALL_WORKING_IDLE_MS = 10 * 60_000;
const LIVE_CALL_MAX_MS = 30 * 60_000;
/** Time for the goodbye to be said before the line closes. */
const FAREWELL_MS = 8_000;
const MAX_RESULT_CHARS = 4_000;

type LiveCallHandOff = { runId: string | null } | "waiting";

/** What a live call does in the chat it belongs to. */
export interface LiveCallChat {
  /** Saves a line of the call without starting any work. */
  record(role: "user" | "bot", text: string): Promise<void>;
  /** Sends the request through the same path as a message the person typed. */
  handOff(text: string): Promise<LiveCallHandOff>;
  /** What the run wrote, as it would be read aloud. */
  reply(runId: string): Promise<string>;
}

export interface LiveCallSession {
  /** The provider's events, handled one at a time in order. */
  onEvent(event: LiveCallEvent): void;
  /** Events of the call's own chat. */
  onThreadEvent(event: ProductEvent): void;
  attach(call: LiveCall, opening?: string): void;
  close(): Promise<void>;
}

export function createLiveCallSession(options: {
  callId: string;
  chat: LiveCallChat;
  /** Called once, when the call is over for any reason. */
  onClosed: () => void;
}): LiveCallSession {
  const { chat } = options;
  let call: LiveCall | null = null;
  let closing: Promise<void> | null = null;
  let over = false;
  let work = Promise.resolve();
  /** What the caller said in the turn under way, not yet saved. */
  let heard: string[] = [];
  let toolCalls: Extract<LiveCallEvent, { type: "tool_call" }>[] = [];
  const pending = new Set<string>();
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let farewellTimer: ReturnType<typeof setTimeout> | undefined;
  const maxTimer = setTimeout(() => void close(), LIVE_CALL_MAX_MS);

  const active = () => {
    clearTimeout(idleTimer);
    if (over) return;
    idleTimer = setTimeout(
      () => void close(),
      pending.size > 0 ? LIVE_CALL_WORKING_IDLE_MS : LIVE_CALL_IDLE_MS,
    );
  };

  const queue = (task: () => Promise<void>) => {
    work = work.then(task).catch((error: unknown) => {
      // The text of a call is never logged, only that a step of it failed.
      getLogger().warn("live call step failed", {
        reason: error instanceof Error ? error.name : "unknown",
      });
    });
  };

  const saveHeard = async () => {
    const words = heard.join(" ");
    heard = [];
    if (words) await chat.record("user", words);
  };

  const handOff = async (spoke: boolean) => {
    const [first, ...rest] = toolCalls;
    toolCalls = [];
    for (const extra of rest) call?.toolResult(extra.callId, LIVE_CALL_STARTED_OUTPUT, false);
    if (!first) return;
    // Their own words are the message; the model's summary only stands in when none arrived.
    const text = heard.join(" ") || requestOf(first.arguments);
    heard = [];
    let output = LIVE_CALL_STARTED_OUTPUT;
    let respond = !spoke;
    try {
      const sent = text ? await chat.handOff(text) : null;
      if (sent === "waiting") {
        output = LIVE_CALL_WAITING_OUTPUT;
        respond = true;
        await chat.record("user", text);
      } else if (sent?.runId) pending.add(sent.runId);
      else if (!sent) output = LIVE_CALL_REFUSED_OUTPUT;
    } catch (error) {
      call?.toolResult(first.callId, LIVE_CALL_REFUSED_OUTPUT, true);
      throw error;
    }
    call?.toolResult(first.callId, output, respond);
    active();
  };

  const handle = async (event: LiveCallEvent) => {
    switch (event.type) {
      case "speech_started":
        return;
      case "heard":
        heard.push(event.text);
        return;
      case "tool_call":
        if (event.name === "ask_agent") toolCalls.push(event);
        return;
      case "turn_done":
        if (toolCalls.length > 0) await handOff(event.spoke);
        else await saveHeard();
        return;
      case "said":
        // A report repeats the bot's own reply, which is already in the chat.
        if (event.report) return;
        await chat.record("bot", event.interrupted ? `${event.text}…` : event.text);
        return;
      case "closed":
        if (event.error) getLogger().warn("live call dropped");
        await saveHeard();
        finish();
        return;
    }
  };

  const finish = () => {
    if (over) return;
    over = true;
    clearTimeout(idleTimer);
    clearTimeout(maxTimer);
    clearTimeout(farewellTimer);
    options.onClosed();
  };

  const close = () => {
    closing ??= (async () => {
      await bestEffort("close the live call", call?.close() ?? Promise.resolve());
      await work;
      await bestEffort("save the last words of a live call", saveHeard());
      finish();
    })();
    return closing;
  };

  const report = (runId: string, type: string) => {
    if (type === "run.waiting_input") {
      call?.instruct(LIVE_CALL_NEEDS_SCREEN_INSTRUCTION);
      return;
    }
    pending.delete(runId);
    queue(async () => {
      const reply = type === "run.completed" ? await chat.reply(runId) : "";
      if (over) return;
      if (reply) call?.instruct(liveCallResultInstruction(reply.slice(0, MAX_RESULT_CHARS)));
      else if (type === "run.failed") call?.instruct(LIVE_CALL_FAILED_INSTRUCTION);
      active();
    });
  };

  return {
    onEvent: (event) => {
      if (event.type !== "closed") active();
      queue(() => handle(event));
    },
    onThreadEvent: (event) => {
      if (over) return;
      if (event.type === "thread.cleared") {
        void close();
        return;
      }
      if (event.type === "thread.call.ended" && event.payload.callId === options.callId) {
        const farewell = event.payload.farewell;
        if (typeof farewell === "string" && farewell.trim()) {
          call?.instruct(liveCallFarewellInstruction(farewell.trim()));
        }
        farewellTimer ??= setTimeout(() => void close(), FAREWELL_MS);
        return;
      }
      const runId = event.runId;
      if (!runId || !pending.has(runId)) return;
      if (
        event.type === "run.waiting_input" ||
        event.type === "run.completed" ||
        event.type === "run.failed" ||
        event.type === "run.cancelled"
      ) {
        active();
        report(runId, event.type);
      }
    },
    attach: (opened, opening) => {
      call = opened;
      active();
      if (opening) opened.instruct(liveCallOpeningInstruction(opening));
    },
    close,
  };
}

function requestOf(args: string): string {
  try {
    const request = (JSON.parse(args) as { request?: unknown }).request;
    return typeof request === "string" ? request.trim().slice(0, MAX_RESULT_CHARS) : "";
  } catch {
    return "";
  }
}
