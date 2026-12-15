import { describe, expect, it } from "vitest";
import { flush } from "../primitives/async.test-support.js";
import { createGroupReplyQueue, groupCallReplies } from "./group-call.js";

const text = (value: string) => [{ kind: "text" as const, text: value }];
const members = [
  { botId: "a", name: "Ada" },
  { botId: "b", name: "Bo" },
];
const none = { said: new Set<string>(), droppedRunIds: new Set<string>() };

describe("groupCallReplies", () => {
  const messages = [
    { id: "old", role: "bot", botId: "a", runId: "r0", blocks: text("Earlier.") },
    { id: "u", role: "user", blocks: text("Hi both") },
    { id: "m1", role: "bot", botId: "a", runId: "r1", blocks: text("Hello from Ada.") },
    { id: "m2", role: "bot", botId: "b", runId: "r2", blocks: text("Bo here.") },
    { id: "m3", role: "bot", botId: "b", runId: "r3", blocks: text("Still writing.") },
    { id: "x", role: "bot", botId: "zed", runId: "r4", blocks: text("Not a member.") },
  ];
  const finished = (message: { runId?: string }) => message.runId !== "r3";

  it("returns the finished replies after the latest turn, named, in order", () => {
    expect(groupCallReplies(messages, members, none, finished)).toEqual([
      { id: "m1", botId: "a", name: "Ada", text: "Hello from Ada." },
      { id: "m2", botId: "b", name: "Bo", text: "Bo here." },
    ]);
  });

  it("skips what was said and what the caller cut off", () => {
    const replies = groupCallReplies(
      messages,
      members,
      { said: new Set(["m1"]), droppedRunIds: new Set(["r2"]) },
      finished,
    );
    expect(replies).toEqual([]);
  });
});

describe("createGroupReplyQueue", () => {
  it("says replies one at a time and reports once, when all are said", async () => {
    const events: string[] = [];
    let active = 0;
    const queue = createGroupReplyQueue(async (reply) => {
      active += 1;
      expect(active).toBe(1);
      events.push(`start ${reply.name}`);
      await Promise.resolve();
      events.push(`end ${reply.name}`);
      active -= 1;
    });
    let drained = 0;
    queue.enqueue({ id: "1", botId: "a", name: "Ada", text: "a" }, () => {
      drained += 1;
    });
    const done = new Promise<void>((resolve) =>
      queue.enqueue({ id: "2", botId: "b", name: "Bo", text: "b" }, () => {
        drained += 1;
        resolve();
      }),
    );
    expect(queue.busy).toBe(true);
    await done;
    expect(events).toEqual(["start Ada", "end Ada", "start Bo", "end Bo"]);
    expect(drained).toBe(1);
    expect(queue.busy).toBe(false);
  });

  it("drops what is queued when the caller cuts in", async () => {
    const said: string[] = [];
    const queue = createGroupReplyQueue(async (reply) => {
      said.push(reply.name);
    });
    let drained = false;
    queue.enqueue({ id: "1", botId: "a", name: "Ada", text: "a" }, () => {
      drained = true;
    });
    queue.enqueue({ id: "2", botId: "b", name: "Bo", text: "b" }, () => {
      drained = true;
    });
    queue.drop();
    await flush();
    expect(said).toEqual([]);
    expect(drained).toBe(false);
    expect(queue.busy).toBe(false);
  });
});
