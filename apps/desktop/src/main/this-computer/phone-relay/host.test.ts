/**
 * The whole path on this machine: the phone's client, the local relay, this computer's endpoint and
 * a stand-in API, over real sockets.
 */
import { randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { PHONE_CHANNEL_CLIENT_IP } from "@lares/contracts";
import { pollUntil } from "@lares/core";
import type { NodeRelay } from "@lares/relay/node-relay";
import { startNodeRelay } from "@lares/relay/node-relay";
import type { ComputerConnectionOptions, WireSocket } from "@lares/relay-protocol";
import { ComputerConnection, fromBase64Url, generateKeyPair } from "@lares/relay-protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PhoneHost } from "./host.js";
import { relayReachable } from "./reach.js";
import { sessionLookup } from "./session-check.js";
import type { RelayIdentity } from "./store.js";
import { newRelayIdentity } from "./store.js";

const random = (length: number) => new Uint8Array(randomBytes(length));
const socket = (url: string) => new WebSocket(url) as unknown as WireSocket;
const POLL = { intervalMs: 10, timeoutMs: 5_000, waitingFor: "the connection" };

let relay: NodeRelay;
let api: http.Server;
let host: PhoneHost;
let identity: RelayIdentity;
let pushEvent: (text: string) => void;
let requests: { path: string; headers: http.IncomingHttpHeaders }[];
const connections: ComputerConnection[] = [];
let lanHost: string | null;
/** Sessions the stand-in server still knows, and whether it answers at all. */
let ended: boolean;
let down: boolean;

async function startHost() {
  const next = new PhoneHost({
    identity,
    relayUrl: relay.url,
    webPort: () => (api.address() as AddressInfo).port,
    lanAddresses: () => ["127.0.0.1"],
    lanHost,
    save: async () => undefined,
    checkMs: 50,
    ...sessionLookup(() => `http://127.0.0.1:${(api.address() as AddressInfo).port}`),
  });
  await next.start();
  await pollUntil(async () => next.relayConnected, POLL);
  return next;
}

beforeEach(async () => {
  requests = [];
  ended = false;
  down = false;
  lanHost = null;
  relay = await startNodeRelay();
  api = http.createServer(async (request, response) => {
    requests.push({ path: request.url!, headers: request.headers });
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    if (
      request.url === "/api/auth/get-session?disableRefresh=true" ||
      request.url === "/api/auth/get-session"
    ) {
      if (down) response.writeHead(503).end("null");
      else
        response
          .writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify(ended ? null : { session: { id: "session-of-token-1" } }));
    } else if (request.url === "/api/auth/phone-pairing/exchange") {
      response.writeHead(200, { "set-auth-token": "token-1", "set-cookie": "a=b" }).end("{}");
    } else if (request.url === "/rpc/threads/subscribe") {
      response.writeHead(200, { "content-type": "text/event-stream" });
      pushEvent = (text) => response.write(`data: ${text}\n\n`);
      pushEvent("first");
    } else {
      response.writeHead(200, { "content-type": "application/json" }).end(body || "{}");
    }
  });
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  identity = newRelayIdentity();
  host = await startHost();
});

afterEach(async () => {
  for (const connection of connections.splice(0)) connection.close();
  host.stop();
  api.closeAllConnections();
  await new Promise((resolve) => api.close(resolve));
  await relay.close();
});

function phone(overrides: Partial<ComputerConnectionOptions> = {}) {
  // A new code replaces the last, so none is made for a phone that brings its own.
  const offer = overrides.target ? null : host.offerPairing();
  const connection = new ComputerConnection({
    target: offer
      ? {
          relayUrl: offer.relayUrl,
          roomId: offer.roomId,
          computerKey: fromBase64Url(offer.key)!,
          lan: offer.lan,
        }
      : overrides.target!,
    phoneKey: generateKeyPair(random),
    ...(offer ? { pairingSecret: fromBase64Url(offer.secret)! } : {}),
    random,
    socket,
    ...overrides,
  });
  connections.push(connection);
  return connection;
}

const call = (connection: ComputerConnection, path: string, body = "{}") =>
  connection.fetch(new URL(`https://computer.invalid${path}`), {
    method: "POST",
    headers: {
      authorization: "Bearer token-1",
      "x-forwarded-for": "127.0.0.1",
      "x-lares-client-ip": "127.0.0.1",
      "x-lares-local-owner-key": "guess",
      "x-lares-space-id": "space-1",
    },
    body,
  });

async function paired(overrides: Partial<ComputerConnectionOptions> = {}) {
  const connection = phone(overrides);
  const response = await call(connection, "/api/auth/phone-pairing/exchange");
  expect(response.headers.get("set-auth-token")).toBe("token-1");
  expect(response.headers.get("set-cookie")).toBeNull();
  connection.paired();
  return connection;
}

const nextText = async (reader: ReadableStreamDefaultReader<Uint8Array>) =>
  new TextDecoder().decode((await reader.read()).value);

describe("a paired phone away from home", () => {
  it("pairs, sends a message, streams a reply and moves a file both ways", async () => {
    const connection = await paired();
    expect(identity.phones).toEqual([
      { key: expect.any(String), sessionId: "session-of-token-1", token: "token-1" },
    ]);

    expect(await (await call(connection, "/rpc/threads/send", '{"text":"hi"}')).json()).toEqual({
      text: "hi",
    });
    const { headers } = requests.findLast((request) => request.path === "/rpc/threads/send")!;
    expect(headers["x-forwarded-for"]).toBe(PHONE_CHANNEL_CLIENT_IP);
    expect(headers["x-lares-space-id"]).toBe("space-1");
    expect(headers["x-lares-client-ip"]).toBeUndefined();
    expect(headers["x-lares-local-owner-key"]).toBeUndefined();

    const reply = (await call(connection, "/rpc/threads/subscribe")).body!.getReader();
    expect(await nextText(reply)).toContain("first");
    pushEvent("second");
    expect(await nextText(reply)).toContain("second");
    await reply.cancel();

    const file = random(1_500_000).toString();
    const echoed = await (await call(connection, "/rpc/artifacts/create", file)).text();
    expect(echoed).toBe(file);
    expect(connection.state).toBe("relay");

    const wire = Buffer.concat(relay.seen).toString("latin1");
    for (const secret of ["token-1", "threads/send", '"text"']) expect(wire).not.toContain(secret);
  });

  it("uses the home network first and falls back to the relay by itself", async () => {
    lanHost = "127.0.0.1";
    host.stop();
    host = await startHost();
    const connection = await paired({ timings: { directRetryMs: 0 } });
    expect(connection.state).toBe("direct");
    expect(relay.seen).toHaveLength(0);
    // Leaving home: the listener is gone, the relay still works.
    host.stop();
    lanHost = null;
    host = await startHost();
    await pollUntil(async () => connection.state === "idle", POLL);
    expect((await call(connection, "/rpc/me")).ok).toBe(true);
    expect(connection.state).toBe("relay");
    // And coming back.
    host.stop();
    lanHost = "127.0.0.1";
    host = await startHost();
    await pollUntil(async () => connection.state === "idle", POLL);
    await call(connection, "/rpc/me");
    expect(connection.state).toBe("direct");
  });

  it("says the computer is offline, resumes when it returns, and stops when revoked", async () => {
    const connection = await paired();
    const reply = (await call(connection, "/rpc/threads/subscribe")).body!.getReader();
    await reply.read();
    host.stop();
    await expect(reply.read()).rejects.toThrow("Network request failed");
    await expect(call(connection, "/rpc/me")).rejects.toThrow("Network request failed");
    expect(connection.state).toBe("computer-offline");

    host = await startHost();
    const live = (await call(connection, "/rpc/threads/subscribe")).body!.getReader();
    await live.read();
    await host.revoke("session-of-token-1");
    await expect(live.read()).rejects.toThrow("Network request failed");
    await expect(call(connection, "/rpc/me")).rejects.toThrow("Network request failed");
    expect(identity.phones).toEqual([]);
  });

  it("is cut off when its session ends on the server, but not while the server is down", async () => {
    const connection = await paired();
    const live = (await call(connection, "/rpc/threads/subscribe")).body!.getReader();
    await live.read();

    const lookups = () => requests.filter((r) => r.path.startsWith("/api/auth/get-session")).length;
    const askedTwiceMore = async () => {
      const before = lookups();
      await pollUntil(async () => lookups() >= before + 2, POLL);
    };
    down = true;
    ended = true;
    await askedTwiceMore();
    expect(identity.phones).toHaveLength(1);
    // Nothing listening at all says nothing about the session either.
    expect(await sessionLookup(() => "http://127.0.0.1:1").sessionGone("token-1")).toBe(false);

    down = false;
    await expect(live.read()).rejects.toThrow("Network request failed");
    await pollUntil(async () => identity.phones.length === 0, POLL);
    await expect(call(connection, "/rpc/me")).rejects.toThrow("Network request failed");
  });

  it("works again by itself after the relay restarts", async () => {
    const connection = await paired();
    const port = Number(new URL(relay.url).port);
    await relay.close();
    await pollUntil(async () => !host.relayConnected && connection.state === "idle", POLL);
    relay = await startNodeRelay(port);
    await pollUntil(async () => host.relayConnected, POLL);
    expect(await (await call(connection, "/rpc/me", '{"again":true}')).json()).toEqual({
      again: true,
    });
    expect(connection.state).toBe("relay");
  });

  it("tells a relay that answers from one that is not there", async () => {
    expect(await relayReachable(relay.url)).toBe(true);
    expect(await relayReachable("ws://127.0.0.1:1")).toBe(false);
    // Something that accepts the connection and then says nothing.
    const silent = http.createServer().on("upgrade", () => undefined);
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const url = `ws://127.0.0.1:${(silent.address() as AddressInfo).port}`;
    expect(await relayReachable(url, 200)).toBe(false);
    silent.closeAllConnections();
    silent.close();
  });

  it("says when the relay is unavailable", async () => {
    const connection = await paired({ timings: { relayMs: 500 } });
    host.stop();
    await relay.close();
    await pollUntil(async () => connection.state === "idle", POLL);
    await expect(call(connection, "/rpc/me")).rejects.toThrow("Network request failed");
    expect(connection.state).toBe("relay-unavailable");
  });
});

describe("refused", () => {
  it("routes a phone may not use", async () => {
    const connection = await paired();
    const before = requests.length;
    for (const path of [
      "/api/auth/local-owner/sign-in",
      "/api/auth/phone-pairing/create",
      "/rpc/me/../../api/devices/connect",
      "/rpc/me?x=1",
      "//example.com/rpc/me",
      "/internal/health",
    ]) {
      const stream = await connection.fetch(new URL("https://computer.invalid/rpc/me"), {
        method: "POST",
      });
      expect(stream.ok).toBe(true);
      const url = { pathname: path, search: "", href: path } as URL;
      expect((await connection.fetch(url, { method: "POST" })).status, path).toBe(403);
    }
    const forwarded = requests
      .slice(before)
      .filter((r) => !r.path.startsWith("/api/auth/get-session"));
    expect(forwarded.every((request) => request.path === "/rpc/me")).toBe(true);
  });

  it("anything but pairing before the phone has its session", async () => {
    const connection = phone();
    expect((await call(connection, "/rpc/threads/send")).status).toBe(403);
    expect(identity.phones).toEqual([]);
  });

  it("a wrong computer key, an unknown phone and a used code", async () => {
    const offer = host.offerPairing();
    const target = {
      relayUrl: offer.relayUrl,
      roomId: offer.roomId,
      computerKey: fromBase64Url(offer.key)!,
      lan: [],
    };
    const timings = { relayMs: 500 };
    const wrongKey = phone({
      target: { ...target, computerKey: generateKeyPair(random).publicKey },
      timings,
    });
    await expect(call(wrongKey, "/rpc/health")).rejects.toThrow("Network request failed");
    const unknown = phone({ target, timings });
    await expect(call(unknown, "/rpc/health")).rejects.toThrow("Network request failed");
    const code = host.offerPairing();
    const pairingSecret = fromBase64Url(code.secret)!;
    await paired({ target, pairingSecret });
    const second = phone({ target, pairingSecret, timings });
    await expect(call(second, "/rpc/health")).rejects.toThrow("Network request failed");
  });

  it("a replayed message, by closing the connection", async () => {
    let replay = false;
    const connection = await paired({
      socket: (url) => {
        const inner = socket(url);
        const send = inner.send.bind(inner);
        inner.send = (data) => {
          send(data);
          if (replay && typeof data !== "string") send(data);
        };
        return inner;
      },
    });
    const reply = (await call(connection, "/rpc/threads/subscribe")).body!.getReader();
    await reply.read();
    const before = requests.length;
    replay = true;
    const sent = call(connection, "/rpc/threads/send");
    await expect(reply.read()).rejects.toThrow("Network request failed");
    await sent.catch(() => undefined);
    expect(requests.length).toBeLessThanOrEqual(before + 1);
  });

  it("someone else taking over the room", async () => {
    const thief = new WebSocket(`${relay.url}/v1/rooms/${host.roomId}/computer`);
    const code = await new Promise<number>((resolve) => {
      thief.onclose = (event) => resolve(event.code);
      thief.onmessage = () => thief.send(JSON.stringify({ t: "auth", key: "00", sig: "00" }));
    });
    expect(code).toBe(4401);
    const connection = await paired();
    expect(connection.state).toBe("relay");
  });
});
