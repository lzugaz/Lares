import type { IncomingMessage } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { AdapterContext, LiveCallEvent } from "@lares/adapter-kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WebSocket } from "ws";
import { WebSocketServer } from "ws";
import { endOpenAILiveCall, openOpenAILiveCall } from "./openai-live-call.js";

const context = {
  operationId: "op",
  traceId: "trace",
  spaceId: "space",
  userId: "user",
  signal: new AbortController().signal,
} as AdapterContext;

/** A stand-in for the speech service: the call endpoints and the socket that controls a call. */
describe("OpenAI live call", () => {
  let http: ReturnType<typeof createServer>;
  let wss: WebSocketServer;
  let options: { api: string; sideband: string; transcriptWaitMs: number };
  let requests: { url: string; authorization?: string; body: string }[];
  let upgrades: IncomingMessage[];
  let socket: WebSocket | undefined;
  let received: Record<string, unknown>[];
  let events: LiveCallEvent[];
  let rejectUpgrade: boolean;

  beforeEach(async () => {
    requests = [];
    upgrades = [];
    received = [];
    events = [];
    socket = undefined;
    rejectUpgrade = false;
    http = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => {
        body += chunk;
      });
      request.on("end", () => {
        const url = request.url ?? "";
        requests.push({ url, authorization: request.headers.authorization, body });
        if (url === "/v1/realtime/calls") {
          response.writeHead(201, { location: "/v1/realtime/calls/rtc_1" });
          response.end("answer-sdp");
          return;
        }
        response.writeHead(200);
        response.end();
      });
    });
    wss = new WebSocketServer({ noServer: true });
    http.on("upgrade", (request, raw, head) => {
      upgrades.push(request);
      if (rejectUpgrade) {
        raw.end("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n");
        return;
      }
      wss.handleUpgrade(request, raw, head, (ws) => {
        socket = ws;
        ws.on("message", (data) => received.push(JSON.parse(data.toString())));
      });
    });
    await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
    const port = (http.address() as AddressInfo).port;
    options = {
      api: `http://127.0.0.1:${port}/v1`,
      sideband: `ws://127.0.0.1:${port}/v1/realtime`,
      transcriptWaitMs: 1_000,
    };
  });

  afterEach(async () => {
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    http.closeAllConnections();
    await new Promise<void>((resolve) => http.close(() => resolve()));
  });

  const open = () =>
    openOpenAILiveCall(
      {
        apiKey: "sk-test",
        instructions: "You are Ada.",
        tools: [{ name: "ask_agent", description: "Do work.", parameters: { type: "object" } }],
        offer: "offer-sdp",
        onEvent: (event) => events.push(event),
      },
      context,
      options,
    );

  const serve = (event: Record<string, unknown>) => socket?.send(JSON.stringify(event));
  const sentTypes = () => received.map((event) => event.type);

  it("opens the call with the key from the server and controls it over a second socket", async () => {
    const call = await open();

    expect(call).toMatchObject({ answer: "answer-sdp", ref: "rtc_1" });
    expect(requests[0]?.authorization).toBe("Bearer sk-test");
    expect(requests[0]?.body).toContain("offer-sdp");
    expect(requests[0]?.body).toContain('"interrupt_response":true');
    expect(upgrades[0]?.url).toBe("/v1/realtime?call_id=rtc_1");

    await call.close();
    expect(requests.at(-1)?.url).toBe("/v1/realtime/calls/rtc_1/hangup");
    await vi.waitFor(() => expect(events).toContainEqual({ type: "closed" }));
  });

  it("marks a reply the caller talked over and does not ask for one while they speak", async () => {
    const call = await open();
    await vi.waitFor(() => expect(socket).toBeDefined());

    serve({ type: "response.created", response: { id: "r1" } });
    serve({
      type: "response.output_audio_transcript.done",
      response_id: "r1",
      transcript: "Here is a long story",
    });
    serve({ type: "input_audio_buffer.speech_started" });
    serve({ type: "output_audio_buffer.cleared", response_id: "r1" });
    serve({ type: "response.done", response: { id: "r1", status: "cancelled" } });
    await vi.waitFor(() =>
      expect(events).toContainEqual({
        type: "said",
        text: "Here is a long story",
        report: false,
        interrupted: true,
      }),
    );

    call.instruct("The work is done.");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sentTypes()).not.toContain("response.create");

    serve({ type: "input_audio_buffer.speech_stopped" });
    // The service answers the caller by itself; the report waits for that reply to end.
    serve({ type: "response.created", response: { id: "r2" } });
    serve({ type: "response.done", response: { id: "r2" } });
    await vi.waitFor(() => expect(sentTypes()).toContain("response.create"));
    await call.close();
  });

  it("reports the caller's words before the tool call they led to", async () => {
    const call = await open();
    await vi.waitFor(() => expect(socket).toBeDefined());

    serve({ type: "input_audio_buffer.committed", item_id: "i1" });
    serve({ type: "response.created", response: { id: "r1" } });
    serve({
      type: "response.done",
      response: {
        id: "r1",
        output: [{ type: "function_call", call_id: "c1", name: "ask_agent", arguments: "{}" }],
      },
    });
    serve({
      type: "conversation.item.input_audio_transcription.completed",
      item_id: "i1",
      transcript: "Check my mail",
    });
    await vi.waitFor(() => expect(events.map((event) => event.type)).toContain("turn_done"));
    expect(events.map((event) => event.type)).toEqual(["heard", "tool_call", "turn_done"]);

    call.toolResult("c1", "Started.", true);
    await vi.waitFor(() =>
      expect(sentTypes()).toEqual(["conversation.item.create", "response.create"]),
    );
    await call.close();
  });

  it("reports a dropped connection", async () => {
    await open();
    await vi.waitFor(() => expect(socket).toBeDefined());

    socket?.terminate();

    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({ type: "closed", error: expect.any(String) }),
    );
  });

  it("hangs up a call it cannot control", async () => {
    rejectUpgrade = true;

    await expect(open()).rejects.toThrow();

    expect(requests.at(-1)?.url).toBe("/v1/realtime/calls/rtc_1/hangup");
  });

  it("treats a call that is already gone as ended", async () => {
    http.removeAllListeners("request");
    http.on("request", (_request, response) => {
      response.writeHead(404);
      response.end();
    });

    await expect(endOpenAILiveCall("sk-test", "rtc_1", context, options)).resolves.toBeUndefined();
  });
});
