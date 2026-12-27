import type { AssistantMessage, AssistantMessageEvent } from "@earendil-works/pi-ai";
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";

/**
 * Shows a reply's first tool call while it is being written. It listens before the retry buffer,
 * which holds a reply back until it can no longer be repeated.
 */
export function withToolArguments(
  stream: AssistantMessageEventStream,
  nextReply: () => number,
  written: (call: { reply: number; name: string; json: string }) => void,
): AssistantMessageEventStream {
  class ToolArgumentsStream extends AssistantMessageEventStream {
    override async *[Symbol.asyncIterator](): AsyncGenerator<AssistantMessageEvent> {
      let first: number | undefined;
      let json = "";
      let reply = 0;
      for await (const event of stream) {
        // A request repeated inside this stream starts its reply over.
        if (event.type === "start") first = undefined;
        if (event.type === "toolcall_start" && first === undefined) {
          first = event.contentIndex;
          json = "";
          reply = nextReply();
        }
        if (event.type === "toolcall_delta" && event.contentIndex === first) {
          json += event.delta;
          const call = event.partial.content[first];
          if (call?.type === "toolCall" && call.name) written({ reply, name: call.name, json });
        }
        yield event;
      }
    }
    override result(): Promise<AssistantMessage> {
      return stream.result();
    }
  }
  return new ToolArgumentsStream();
}
