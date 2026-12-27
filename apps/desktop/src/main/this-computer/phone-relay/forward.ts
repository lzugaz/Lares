/**
 * Passes one request from a phone's encrypted channel to this computer's own web server. The target
 * is fixed, the path must be on the phone's route list, and only the headers named here are copied,
 * so a phone cannot pick a host, reach another service, or pass for someone at this computer.
 */
import http from "node:http";
import { PHONE_CHANNEL_CLIENT_IP } from "@lares/contracts";
import { LOCAL_OWNER_KEY_HEADER } from "@lares/core/node/local-owner";
import type { Stream } from "@lares/relay-protocol";
import { isPhoneRoute } from "@lares/relay-protocol";

const HEAD_TIMEOUT_MS = 15_000;
export const MAX_PHONE_REQUEST_BYTES = 100 * 1024 * 1024;

const REQUEST_HEADERS = new Set([
  "accept",
  "authorization",
  "baggage",
  "content-type",
  "sentry-trace",
  "x-request-id",
]);
const RESPONSE_HEADERS_DROPPED = new Set([
  "connection",
  "content-length",
  "keep-alive",
  "set-cookie",
  "transfer-encoding",
  "upgrade",
]);

function requestHeaders(raw: unknown): Record<string, string> {
  const headers: Record<string, string> = {
    // The app's own origin; a phone cannot present itself as a browser on this computer.
    origin: "lares://",
    // The API sees a caller from elsewhere, never loopback: see `isLocalClientIp`.
    "x-forwarded-for": PHONE_CHANNEL_CLIENT_IP,
  };
  if (typeof raw !== "object" || raw === null) return headers;
  for (const [name, value] of Object.entries(raw)) {
    const key = name.toLowerCase();
    const allowed =
      REQUEST_HEADERS.has(key) || (key.startsWith("x-lares-") && key !== LOCAL_OWNER_KEY_HEADER);
    if (allowed && typeof value === "string") headers[key] = value;
  }
  return headers;
}

export interface ForwardTarget {
  /** The loopback port of the web server; read per request, since a restart can move it. */
  port: () => number;
  /** True until the phone on this connection has been given its session. */
  pairing: () => boolean;
  /** Runs before the answer reaches the phone; a failure turns it into an error. */
  onResponse: (path: string, status: number, headers: http.IncomingHttpHeaders) => Promise<void>;
}

async function pump(stream: Stream, request: http.ClientRequest) {
  let total = 0;
  for (;;) {
    const chunk = await stream.read();
    if (!chunk) break;
    total += chunk.length;
    if (total > MAX_PHONE_REQUEST_BYTES) throw new Error("Request too large");
    if (!request.write(chunk)) {
      await new Promise<void>((resolve) => {
        const done = () => {
          request.off("drain", done);
          request.off("close", done);
          resolve();
        };
        request.on("drain", done);
        request.on("close", done);
      });
    }
  }
  request.end();
}

export async function forwardStream(stream: Stream, target: ForwardTarget): Promise<void> {
  const refuse = (status: number) => {
    if (stream.error) return;
    stream.sendHead({ status, headers: {} });
    stream.end();
  };
  const timer = setTimeout(() => stream.reset(), HEAD_TIMEOUT_MS);
  let head: { method?: unknown; path?: unknown; headers?: unknown };
  try {
    head = (await stream.head()) as typeof head;
  } catch {
    return;
  } finally {
    clearTimeout(timer);
  }
  const { method, path } = head ?? {};
  if (
    typeof method !== "string" ||
    typeof path !== "string" ||
    !isPhoneRoute(method, path, target.pairing())
  ) {
    return refuse(403);
  }
  const request = http.request({
    host: "127.0.0.1",
    port: target.port(),
    method,
    path,
    headers: requestHeaders(head.headers),
  });
  stream.onClose(() => request.destroy());
  const response = new Promise<http.IncomingMessage>((resolve, reject) => {
    request.once("response", resolve);
    request.once("error", reject);
    request.once("close", () => reject(new Error("Request closed")));
  });
  // A body that fails must end the request; a finished answer makes it moot.
  void pump(stream, request).catch(() => request.destroy());

  let answered = false;
  try {
    const incoming = await response;
    const status = incoming.statusCode ?? 502;
    await target.onResponse(path, status, incoming.headers);
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(incoming.headers)) {
      if (!RESPONSE_HEADERS_DROPPED.has(name) && typeof value === "string") headers[name] = value;
    }
    stream.sendHead({ status, headers });
    answered = true;
    for await (const chunk of incoming) await stream.write(chunk as Buffer);
    stream.end();
  } catch {
    request.destroy();
    if (answered) stream.reset();
    else refuse(502);
  }
}
