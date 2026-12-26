import type { AssistantMessage, AssistantMessageEvent } from "@earendil-works/pi-ai";
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { expect, it } from "vitest";
import { withToolArguments } from "./pi-tool-arguments.js";

const call = (name: string) => ({ type: "toolCall" as const, id: name, name, arguments: {} });
const message = {
  role: "assistant",
  content: [call("do_steps"), call("look")],
  stopReason: "toolUse",
} as unknown as AssistantMessage;

it("shows the first call of each reply as it is written, and starts over with a repeated one", async () => {
  const start = (contentIndex: number): AssistantMessageEvent => ({
    type: "toolcall_start",
    contentIndex,
    partial: message,
  });
  const delta = (contentIndex: number, text: string): AssistantMessageEvent => ({
    type: "toolcall_delta",
    contentIndex,
    delta: text,
    partial: message,
  });
  const source = new AssistantMessageEventStream();
  for (const event of [
    start(0),
    delta(0, '{"a"'),
    delta(0, ":1"),
    start(1),
    delta(1, "{}"),
    { type: "start", partial: message } as AssistantMessageEvent,
    start(0),
    delta(0, "{"),
  ])
    source.push(event);
  source.end(message);
  const written: unknown[] = [];
  let replies = 0;
  let passed = 0;
  const stream = withToolArguments(
    source,
    () => (replies += 1),
    (next) => written.push(next),
  );
  for await (const _ of stream) passed += 1;
  expect(written).toEqual([
    { reply: 1, name: "do_steps", json: '{"a"' },
    { reply: 1, name: "do_steps", json: '{"a":1' },
    { reply: 2, name: "do_steps", json: "{" },
  ]);
  expect(passed).toBe(8);
});
