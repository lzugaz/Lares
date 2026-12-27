import type { AdapterContext, LiveCall, LiveCallEvent, LiveCallRequest } from "@lares/adapter-kit";
import { deadlineSignal } from "@lares/core";
import { bestEffort, getLogger } from "@lares/logging";
import WebSocket from "ws";
import {
  readVoiceText,
  requireOk,
  VoiceProviderUnavailableError,
  voiceRequestError,
} from "../../../voice/voice-http.js";
import { OPENAI_REALTIME_MODEL, realtimeVoice } from "./openai-realtime.js";

const API = "https://api.openai.com/v1";
const SIDEBAND_URL = "wss://api.openai.com/v1/realtime";
const TRANSCRIPTION_MODEL = "gpt-4o-mini-transcribe";
const OPEN_TIMEOUT_MS = 15_000;
const CLOSE_TIMEOUT_MS = 5_000;
const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
/** How long a finished reply waits for the words it answers to be written out. */
const TRANSCRIPT_WAIT_MS = 4_000;
/** How long after the caller stops the service is given to start replying by itself. */
const AUTO_REPLY_WAIT_MS = 3_000;

export const OPENAI_LIVE_CALL = {
  defaultModel: OPENAI_REALTIME_MODEL,
  models: [OPENAI_REALTIME_MODEL, "gpt-realtime-2.1-mini"],
  /** The data channel the service expects the browser's offer to carry. */
  channel: "oai-events",
};

interface OpenAILiveCallOptions {
  /** Tests point these at a local server. */
  api?: string;
  sideband?: string;
  transcriptWaitMs?: number;
}

interface ServerEvent {
  type?: string;
  item_id?: string;
  response_id?: string;
  transcript?: string;
  error?: { type?: string; code?: string };
  response?: {
    id?: string;
    status?: string;
    metadata?: Record<string, string> | null;
    output?: { type?: string; call_id?: string; name?: string; arguments?: string }[];
  };
}

interface Reply {
  report: boolean;
  lines: string[];
  /** The service is done sending this reply's audio to the caller, or dropped it. */
  played?: "whole" | "cut";
  done: boolean;
}

type ToolCall = Extract<LiveCallEvent, { type: "tool_call" }>;

export async function endOpenAILiveCall(
  apiKey: string,
  ref: string,
  context: AdapterContext,
  options: OpenAILiveCallOptions = {},
): Promise<void> {
  const res = await fetch(
    `${options.api ?? API}/realtime/calls/${encodeURIComponent(ref)}/hangup`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}` },
      signal: deadlineSignal(CLOSE_TIMEOUT_MS, context.signal),
    },
  );
  // A call that already ended is gone, which is what was asked for.
  if (res.status !== 404) await requireOk(res, "OpenAI", "ending a call");
}

/** Sends the browser's offer with the key from here, then controls the call over a second socket. */
export async function openOpenAILiveCall(
  request: LiveCallRequest,
  context: AdapterContext,
  options: OpenAILiveCallOptions = {},
): Promise<LiveCall> {
  const model = request.model || OPENAI_REALTIME_MODEL;
  const form = new FormData();
  form.set("sdp", request.offer);
  form.set(
    "session",
    JSON.stringify({
      type: "realtime",
      model,
      instructions: request.instructions,
      output_modalities: ["audio"],
      audio: {
        input: {
          noise_reduction: { type: "near_field" },
          transcription: { model: TRANSCRIPTION_MODEL },
          turn_detection: {
            type: "semantic_vad",
            create_response: true,
            // Over WebRTC the service also drops the audio it has queued and forgets what was
            // never played.
            interrupt_response: true,
          },
        },
        output: { voice: realtimeVoice(request.voiceId) },
      },
      tools: request.tools.map((tool) => ({ type: "function", ...tool })),
      tool_choice: "auto",
    }),
  );
  const res = await fetch(`${options.api ?? API}/realtime/calls`, {
    method: "POST",
    headers: { authorization: `Bearer ${request.apiKey}` },
    body: form,
    signal: deadlineSignal(OPEN_TIMEOUT_MS, request.signal ?? context.signal),
  });
  await requireOk(res, "OpenAI", "starting a call");
  const answer = await readVoiceText(res);
  const ref = res.headers.get("location")?.split("/").filter(Boolean).pop();
  if (!answer || !ref) throw new VoiceProviderUnavailableError();
  try {
    return await control(request, options, ref, answer, () =>
      endOpenAILiveCall(request.apiKey, ref, context, options),
    );
  } catch (error) {
    // A call nobody controls must not stay open on the person's account.
    await bestEffort(
      "end an uncontrolled live call",
      endOpenAILiveCall(request.apiKey, ref, context, options),
    );
    throw error;
  }
}

function control(
  request: LiveCallRequest,
  options: OpenAILiveCallOptions,
  ref: string,
  answer: string,
  hangUp: () => Promise<void>,
): Promise<LiveCall> {
  const log = getLogger();
  const url = new URL(options.sideband ?? SIDEBAND_URL);
  url.searchParams.set("call_id", ref);
  const ws = new WebSocket(url, {
    headers: { authorization: `Bearer ${request.apiKey}` },
    maxPayload: MAX_MESSAGE_BYTES,
    handshakeTimeout: OPEN_TIMEOUT_MS,
    followRedirects: false,
    perMessageDeflate: false,
  });
  const emit = (event: LiveCallEvent) => request.onEvent(event);
  const send = (event: Record<string, unknown>) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(event));
  };
  let opened = false;
  let closedOnPurpose = false;
  let closeReported = false;

  const replies = new Map<string, Reply>();
  /** Caller turns still being written out. */
  const writing = new Set<string>();
  const finished: { calls: ToolCall[]; spoke: boolean }[] = [];
  let writingTimer: ReturnType<typeof setTimeout> | undefined;
  let replying = false;
  let callerSpeaking = false;
  let autoReplyTimer: ReturnType<typeof setTimeout> | undefined;
  /** Replies we owe the model a turn for: it must not be asked while it is already in one. */
  const owed: { instruction?: string }[] = [];

  const askForReply = () => {
    if (replying || callerSpeaking || autoReplyTimer) return;
    const next = owed.shift();
    if (!next) return;
    replying = true;
    if (next.instruction !== undefined) {
      send({
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "system",
          content: [{ type: "input_text", text: next.instruction }],
        },
      });
    }
    send({
      type: "response.create",
      ...(next.instruction !== undefined ? { response: { metadata: { report: "true" } } } : {}),
    });
  };

  const say = (id: string, reply: Reply) => {
    for (const text of reply.lines.splice(0)) {
      emit({ type: "said", text, report: reply.report, interrupted: reply.played === "cut" });
    }
    if (reply.done) replies.delete(id);
  };

  const finishTurns = (force = false) => {
    if (writing.size > 0 && !force) return;
    clearTimeout(writingTimer);
    writingTimer = undefined;
    writing.clear();
    for (const turn of finished.splice(0)) {
      for (const call of turn.calls) emit(call);
      emit({ type: "turn_done", spoke: turn.spoke });
    }
  };

  const flush = () => {
    for (const [id, reply] of replies) say(id, reply);
    finishTurns(true);
  };

  const onMessage = (event: ServerEvent) => {
    switch (event.type) {
      case "input_audio_buffer.speech_started":
        callerSpeaking = true;
        emit({ type: "speech_started" });
        return;
      case "input_audio_buffer.speech_stopped":
        callerSpeaking = false;
        clearTimeout(autoReplyTimer);
        autoReplyTimer = setTimeout(() => {
          autoReplyTimer = undefined;
          askForReply();
        }, AUTO_REPLY_WAIT_MS);
        return;
      case "input_audio_buffer.committed":
        if (event.item_id) writing.add(event.item_id);
        return;
      case "conversation.item.input_audio_transcription.completed":
      case "conversation.item.input_audio_transcription.failed": {
        const text = event.transcript?.trim();
        if (text) emit({ type: "heard", text });
        if (event.item_id) writing.delete(event.item_id);
        finishTurns();
        return;
      }
      case "response.created": {
        clearTimeout(autoReplyTimer);
        autoReplyTimer = undefined;
        replying = true;
        const id = event.response?.id;
        if (!id) return;
        // A reply the service never reported as played is as played as it will get.
        for (const [other, reply] of replies) say(other, reply);
        replies.set(id, {
          report: event.response?.metadata?.report === "true",
          lines: [],
          done: false,
        });
        return;
      }
      case "response.output_audio_transcript.done": {
        const text = event.transcript?.trim();
        if (text) replies.get(event.response_id ?? "")?.lines.push(text);
        return;
      }
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared": {
        const id = event.response_id ?? "";
        const reply = replies.get(id);
        if (!reply) return;
        reply.played = event.type === "output_audio_buffer.cleared" ? "cut" : "whole";
        if (reply.done) say(id, reply);
        return;
      }
      case "response.done": {
        replying = false;
        const id = event.response?.id ?? "";
        const reply = replies.get(id);
        const calls: ToolCall[] = [];
        for (const item of event.response?.output ?? []) {
          if (item.type !== "function_call" || !item.call_id || !item.name) continue;
          calls.push({
            type: "tool_call",
            callId: item.call_id,
            name: item.name,
            arguments: item.arguments ?? "{}",
          });
        }
        const spoke = Boolean(reply?.lines.length);
        if (reply) {
          reply.done = true;
          if (event.response?.status === "cancelled") reply.played = "cut";
          if (reply.played || !spoke) say(id, reply);
        }
        finished.push({ calls, spoke });
        writingTimer ??= setTimeout(
          () => finishTurns(true),
          options.transcriptWaitMs ?? TRANSCRIPT_WAIT_MS,
        );
        finishTurns();
        askForReply();
        return;
      }
      case "error":
        log.warn("OpenAI live call error", {
          errorType: event.error?.type,
          errorCode: event.error?.code,
        });
        return;
    }
  };

  const call: LiveCall = {
    ref,
    answer,
    instruct: (instruction) => {
      owed.push({ instruction });
      askForReply();
    },
    toolResult: (callId, output, respond) => {
      send({
        type: "conversation.item.create",
        item: { type: "function_call_output", call_id: callId, output },
      });
      if (!respond) return;
      owed.push({});
      askForReply();
    },
    close: async () => {
      closedOnPurpose = true;
      await bestEffort("end the live call", hangUp());
      if (ws.readyState === WebSocket.CLOSED) return;
      const closed = new Promise<void>((resolve) => ws.once("close", () => resolve()));
      ws.close(1000);
      const timer = setTimeout(() => ws.terminate(), CLOSE_TIMEOUT_MS);
      await closed;
      clearTimeout(timer);
    },
  };

  return new Promise<LiveCall>((resolve, reject) => {
    ws.on("unexpected-response", (req, res) => {
      reject(voiceRequestError(res.statusCode ?? 0, "OpenAI", "starting a call", null));
      res.resume();
      req.destroy();
    });
    ws.on("open", () => {
      opened = true;
      resolve(call);
    });
    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      let event: ServerEvent;
      try {
        event = JSON.parse(data.toString()) as ServerEvent;
      } catch {
        log.warn("OpenAI live call sent an unreadable event");
        return;
      }
      onMessage(event);
    });
    ws.on("error", (error) => {
      log.warn("OpenAI live call socket error", { error });
    });
    ws.on("close", (code) => {
      clearTimeout(autoReplyTimer);
      autoReplyTimer = undefined;
      if (!opened) {
        reject(
          new VoiceProviderUnavailableError(undefined, { cause: new Error(`closed ${code}`) }),
        );
        return;
      }
      if (closeReported) return;
      closeReported = true;
      flush();
      // The service closes this socket normally when the call itself ends.
      emit(
        closedOnPurpose || code === 1000
          ? { type: "closed" }
          : { type: "closed", error: `The voice service hung up (${code}).` },
      );
    });
  });
}
