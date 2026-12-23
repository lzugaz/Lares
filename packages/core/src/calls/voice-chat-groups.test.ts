import type { ThreadMessage } from "@lares/contracts";
import { describe, expect, it } from "vitest";
import type { LiveThreadSnapshot } from "../threads/thread-snapshot-events.js";
import { reduceThreadSnapshot } from "../threads/thread-snapshot-events.js";
import {
  callTranscript,
  groupVoiceChats,
  latestSpokenCallReply,
  voiceChatDuration,
  voiceChatSummary,
} from "./voice-chat-groups.js";

let seq = 0;
function message(fields: Partial<ThreadMessage> & { role: ThreadMessage["role"] }): ThreadMessage {
  seq += 1;
  return {
    id: `message-${seq}`,
    threadId: "thread-1",
    seq,
    blocks: [{ kind: "text", text: "Hello" }],
    createdAt: new Date(Date.UTC(2026, 7, 16, 0, 0, seq)).toISOString(),
    ...fields,
  };
}

describe("groupVoiceChats", () => {
  it.each([0, 125])(
    "keeps an initial hang-up marker's metadata (%s seconds)",
    (durationSeconds) => {
      const marker = message({
        role: "bot",
        callId: "call-1",
        runId: "run-1",
        blocks: [
          {
            kind: "voice_call",
            callId: "call-1",
            title: "Deploy check",
            farewell: "Bye",
            durationSeconds,
          },
        ],
      });
      const [group] = groupVoiceChats([marker]);

      expect(group?.kind === "voiceChat" && group.marker).toBe(marker);
      expect(group?.kind === "voiceChat" && voiceChatSummary(group)).toBe("Deploy check");
      expect(group?.kind === "voiceChat" && voiceChatDuration(group)).toBe(durationSeconds);
      expect(latestSpokenCallReply([marker], "call-1")).toBeUndefined();
    },
  );

  it.each([false, true])(
    "closes a segment that starts with a hang-up marker (typed break: %s)",
    (typedBreak) => {
      const opening = message({ role: "user", callId: "call-1", runId: "run-1" });
      const typed = message({ role: "user" });
      const marker = message({
        role: "bot",
        callId: "call-1",
        runId: "run-1",
        blocks: [
          {
            kind: "voice_call",
            callId: "call-1",
            title: "Deploy check",
            farewell: "Bye",
            durationSeconds: 125,
          },
        ],
      });
      const wrapUp = message({ role: "bot", runId: "run-1" });
      const page = [...(typedBreak ? [opening, typed] : []), marker, wrapUp];
      const items = groupVoiceChats(page);
      const group = items[0];

      expect(items.map((item) => item.kind)).toEqual(
        typedBreak ? ["voiceChat", "message", "message"] : ["voiceChat", "message"],
      );
      expect(group?.kind === "voiceChat" && group.messages).toEqual(
        typedBreak ? [opening, marker] : [marker],
      );
      expect(group?.kind === "voiceChat" && group.marker).toBe(marker);
      expect(items.at(-1)).toEqual({ kind: "message", message: wrapUp });
      expect(latestSpokenCallReply(page, "call-1")).toBeUndefined();

      if (!typedBreak) {
        const [expanded] = groupVoiceChats([opening, ...page]);
        expect(expanded?.kind === "voiceChat" && expanded.key).toBe(
          group?.kind === "voiceChat" && group.key,
        );
        expect(expanded?.kind === "voiceChat" && expanded.marker).toBe(marker);
        expect(expanded?.kind === "voiceChat" && voiceChatSummary(expanded)).toBe("Deploy check");
        expect(expanded?.kind === "voiceChat" && voiceChatDuration(expanded)).toBe(125);
      }
    },
  );

  it.each(["ringing", "missed", "answered"] as const)(
    "keeps the calling run's chat reply outside a %s request",
    (status) => {
      const request = message({
        role: "bot",
        callId: "call-1",
        runId: "request-run",
        blocks: [
          {
            kind: "call_request",
            callId: "call-1",
            status,
            reason: "Review",
            opening: "Ready?",
            expiresAt: "2026-10-15T00:00:45Z",
          },
        ],
      });
      const reply = message({ role: "bot", runId: "request-run" });
      const spoken = message({ role: "user", callId: "call-1", runId: "voice-run" });
      const spokenReply = message({ role: "bot", runId: "voice-run" });
      expect(
        groupVoiceChats([request, reply, spoken, spokenReply]).map((item) => item.kind),
      ).toEqual(["voiceChat", "message"]);
    },
  );

  it("keeps two calls in separate groups", () => {
    const items = groupVoiceChats([
      message({ role: "user", callId: "call-1" }),
      message({ role: "user", callId: "call-2" }),
    ]);

    expect(items.map((item) => item.kind)).toEqual(["voiceChat", "voiceChat"]);
    expect(items.flatMap((item) => (item.kind === "voiceChat" ? [item.callId] : []))).toEqual([
      "call-1",
      "call-2",
    ]);
  });

  it("shows one entry while a call with several turns and several bots streams in", () => {
    let snapshot: LiveThreadSnapshot = {
      threadId: "thread-1",
      cursor: 0,
      messages: [],
      olderCursor: null,
      run: null,
    };
    let at = 0;
    const say = (messageId: string, role: "user" | "bot", runId: string, callId?: string) => {
      at += 1;
      snapshot = reduceThreadSnapshot(snapshot, {
        type: "thread.message.created",
        seq: at,
        threadId: "thread-1",
        runId,
        botId: "bot-1",
        createdAt: new Date(Date.UTC(2026, 7, 16, 0, 0, at)).toISOString(),
        payload: { messageId, role, callId, blocks: [{ kind: "text", text: "Hi" }] },
      })!;
      const cards = groupVoiceChats(snapshot.messages as ThreadMessage[]).filter(
        (item) => item.kind === "voiceChat",
      );
      expect(cards).toHaveLength(1);
    };

    for (const turn of ["a", "b", "c"]) {
      say(`said-${turn}`, "user", `run-1-${turn}`, "call-1");
      say(`first-${turn}`, "bot", `run-1-${turn}`, "call-1");
      // A reply on a run no spoken turn is tagged with, published without its call.
      say(`second-${turn}`, "bot", `run-2-${turn}`);
    }
  });

  it("keeps one entry per call when a typed message lands between call turns", () => {
    const items = groupVoiceChats([
      message({ role: "user", callId: "call-1" }),
      message({ role: "user" }),
      message({ role: "user", callId: "call-1" }),
    ]);

    expect(items.map((item) => item.kind)).toEqual(["voiceChat", "message"]);
    expect(items[0]?.kind === "voiceChat" && items[0].messages).toHaveLength(2);
  });

  it("does not speak a typed concurrent reply into the call", () => {
    const callTurn = message({ role: "user", callId: "call-1", runId: "run-1" });
    const callReply = message({ role: "bot", runId: "run-1" });
    const typed = message({ role: "user", runId: "run-1" });
    const typedReply = message({
      role: "bot",
      runId: "run-1",
      blocks: [{ kind: "text", text: "Typed answer" }],
    });

    expect(latestSpokenCallReply([callTurn, callReply], "call-1")?.id).toBe(callReply.id);
    expect(latestSpokenCallReply([callTurn, callReply, typed, typedReply], "call-1")?.id).toBe(
      callReply.id,
    );
  });

  it("stops offering a spoken reply once the hang-up marker closed the card", () => {
    const callTurn = message({ role: "user", callId: "call-1", runId: "run-1" });
    const callReply = message({ role: "bot", runId: "run-1" });
    const marker = message({
      role: "bot",
      runId: "run-1",
      callId: "call-1",
      blocks: [{ kind: "voice_call", callId: "call-1", title: "Done", farewell: "Bye" }],
    });
    const wrapUp = message({
      role: "bot",
      runId: "run-1",
      blocks: [{ kind: "text", text: "Here is the list" }],
    });

    expect(latestSpokenCallReply([callTurn, callReply, marker, wrapUp], "call-1")).toBeUndefined();
  });

  it("keeps one key per call across pages", () => {
    const page = [
      message({ role: "user", callId: "call-1" }),
      message({ role: "user" }),
      message({ role: "user", callId: "call-1" }),
    ];
    const keys = (messages: ThreadMessage[]) =>
      groupVoiceChats(messages).flatMap((item) => (item.kind === "voiceChat" ? [item.key] : []));

    expect(keys(page)).toEqual(["call:call-1"]);
    expect(keys([message({ role: "bot", callId: "call-1" }), ...page])).toEqual(["call:call-1"]);
  });

  it("keeps a reply that lands after the hang-up in chat", () => {
    const items = groupVoiceChats([
      message({ role: "user", callId: "call-1", runId: "run-1" }),
      message({
        role: "bot",
        callId: "call-1",
        blocks: [{ kind: "voice_call", callId: "call-1", title: "Done", farewell: "" }],
      }),
      message({ role: "bot", callId: "call-1", runId: "run-1" }),
    ]);

    expect(items.map((item) => item.kind)).toEqual(["voiceChat", "message"]);
  });

  it("joins the bot reply to the call by runId", () => {
    const items = groupVoiceChats([
      message({ role: "user", callId: "call-1", runId: "run-1" }),
      message({ role: "bot", runId: "run-1" }),
      message({ role: "user" }),
    ]);

    expect(items).toHaveLength(2);
    expect(items[0]?.kind === "voiceChat" && items[0].messages).toHaveLength(2);
    expect(items[1]?.kind).toBe("message");
  });

  it("leaves a typed message and its reply out of the card even on the call's run", () => {
    const items = groupVoiceChats([
      message({ role: "user", callId: "call-1", runId: "run-1" }),
      message({ role: "bot", runId: "run-1" }),
      message({ role: "user", runId: "run-1" }),
      message({ role: "bot", runId: "run-1" }),
    ]);

    expect(items.map((item) => item.kind)).toEqual(["voiceChat", "message", "message"]);
    expect(items[0]?.kind === "voiceChat" && items[0].messages).toHaveLength(2);
  });

  it("closes the group at the call marker and leaves later work of that run outside", () => {
    const items = groupVoiceChats([
      message({ role: "user", callId: "call-1", runId: "run-1" }),
      message({ role: "bot", runId: "run-1" }),
      message({
        role: "bot",
        runId: "run-1",
        blocks: [{ kind: "voice_call", callId: "call-1", title: "Made a list", farewell: "Bye" }],
      }),
      message({
        role: "bot",
        runId: "run-1",
        blocks: [{ kind: "text", text: "Here is the list" }],
      }),
    ]);

    const group = items[0];
    expect(items.map((item) => item.kind)).toEqual(["voiceChat", "message"]);
    expect(group?.kind === "voiceChat" && group.messages).toHaveLength(3);
    expect(group?.kind === "voiceChat" && group.marker?.id).toBe(
      group?.kind === "voiceChat" ? group.messages[2]?.id : undefined,
    );
  });
});

describe("callTranscript", () => {
  it("reads one speaker's messages in a row as one turn, without tool activity", () => {
    const user = message({ role: "user", callId: "call-1", runId: "run-1" });
    const first = message({
      role: "bot",
      runId: "run-1",
      blocks: [{ kind: "text", text: "Let me check." }],
    });
    const working = message({
      role: "bot",
      runId: "run-1",
      blocks: [{ kind: "progress", text: "Searching the web", activity: true }],
    });
    const answer = message({
      role: "bot",
      runId: "run-1",
      blocks: [{ kind: "text", text: "It is at three." }],
    });
    const [group] = groupVoiceChats([user, first, working, answer]);

    expect(group?.kind === "voiceChat" && callTranscript(group)).toEqual([
      { id: user.id, messageIds: [user.id], role: "user", botId: undefined, text: "Hello" },
      {
        id: first.id,
        messageIds: [first.id, working.id, answer.id],
        role: "bot",
        botId: undefined,
        text: "Let me check. It is at three.",
      },
    ]);
  });
});

describe("voiceChatSummary", () => {
  it("does not leave half an emoji at the end of a long sentence", () => {
    const [group] = groupVoiceChats([
      message({ role: "user", callId: "call-1", runId: "run-1" }),
      message({
        role: "bot",
        runId: "run-1",
        blocks: [{ kind: "text", text: `${"a".repeat(118)}😀${"b".repeat(10)}` }],
      }),
    ]);
    const summary = group?.kind === "voiceChat" && voiceChatSummary(group);
    expect(summary).toBe(`${"a".repeat(118)}…`);
    expect(() => encodeURIComponent(summary || "")).not.toThrow();
  });

  it("takes the first sentence of the first spoken bot reply", () => {
    const [group] = groupVoiceChats([
      message({ role: "user", callId: "call-1", runId: "run-1" }),
      message({
        role: "bot",
        runId: "run-1",
        blocks: [{ kind: "text", text: "Deploy is green. I also restarted the worker." }],
      }),
    ]);

    expect(group?.kind === "voiceChat" && voiceChatSummary(group)).toBe("Deploy is green.");
  });

  it.each([false, true])("skips a call request before spoken replies (closed: %s)", (closed) => {
    const messages = [
      message({
        role: "bot",
        callId: "call-1",
        runId: "request-run",
        blocks: [
          {
            kind: "call_request",
            callId: "call-1",
            status: "answered",
            reason: "Review",
            opening: "Ready?",
            expiresAt: "2026-10-15T00:00:45Z",
          },
        ],
      }),
      message({ role: "user", callId: "call-1", runId: "voice-run" }),
      message({ role: "bot", runId: "voice-run", blocks: [{ kind: "text", text: "  " }] }),
      message({
        role: "bot",
        runId: "voice-run",
        blocks: [{ kind: "text", text: "Deploy is green. I also restarted the worker." }],
      }),
      message({
        role: "bot",
        runId: "voice-run",
        blocks: [{ kind: "text", text: "Later reply." }],
      }),
    ];
    if (closed)
      messages.push(
        message({
          role: "bot",
          runId: "voice-run",
          blocks: [{ kind: "voice_call", callId: "call-1", title: "", farewell: "Bye" }],
        }),
      );
    const [group] = groupVoiceChats(messages);
    expect(group?.kind === "voiceChat" && voiceChatSummary(group)).toBe("Deploy is green.");
  });

  it("leaves a call without spoken bot content empty", () => {
    const [group] = groupVoiceChats([
      message({ role: "user", callId: "call-1", runId: "voice-run" }),
      message({ role: "bot", runId: "voice-run", blocks: [{ kind: "text", text: "  " }] }),
      message({
        role: "bot",
        runId: "voice-run",
        blocks: [{ kind: "voice_call", callId: "call-1", title: "", farewell: "Bye" }],
      }),
    ]);
    expect(group?.kind === "voiceChat" && voiceChatSummary(group)).toBe("");
  });

  it("prefers the title the bot hung up with", () => {
    const [group] = groupVoiceChats([
      message({ role: "user", callId: "call-1", runId: "run-1" }),
      message({
        role: "bot",
        runId: "run-1",
        blocks: [{ kind: "text", text: "Deploy is green. I also restarted the worker." }],
      }),
      message({
        role: "bot",
        runId: "run-1",
        blocks: [{ kind: "voice_call", callId: "call-1", title: "Deploy check", farewell: "Bye" }],
      }),
    ]);

    expect(group?.kind === "voiceChat" && voiceChatSummary(group)).toBe("Deploy check");
  });
});

describe("voiceChatDuration", () => {
  it("counts whole seconds between the first and last turn", () => {
    const start = message({ role: "user", callId: "call-1", runId: "run-1" });
    const end = message({ role: "bot", runId: "run-1" });
    const [group] = groupVoiceChats([start, end]);

    expect(group?.kind === "voiceChat" && voiceChatDuration(group)).toBe(
      Math.round((Date.parse(end.createdAt) - Date.parse(start.createdAt)) / 1000),
    );
  });

  it("prefers the connected time the caller recorded on the marker", () => {
    const start = message({ role: "user", callId: "call-1", runId: "run-1" });
    const end = message({
      role: "bot",
      runId: "run-1",
      blocks: [
        { kind: "voice_call", callId: "call-1", title: "", farewell: "", durationSeconds: 83 },
      ],
    });
    const [group] = groupVoiceChats([start, end]);

    expect(group?.kind === "voiceChat" && voiceChatDuration(group)).toBe(83);
  });
});
