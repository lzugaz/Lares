/**
 * The computer's end of Away from home: it connects out to its relay room, listens on the home
 * network, and speaks the same encrypted channel on both. Only a phone holding a key enrolled at
 * pairing, or the one-time secret of a code just shown, gets past the handshake.
 */
import { randomBytes } from "node:crypto";
import type { PairingComputer } from "@lares/contracts";
import { bestEffort } from "@lares/logging";
import {
  Channel,
  HANDSHAKE_MODE,
  Handshake,
  handshakePrologue,
  keyPairFromSecret,
  MAX_WIRE_MESSAGE,
  PAIRING_EXCHANGE_PATH,
  pairingPsk,
  roomIdFor,
  roomPublicKey,
  signRoomChallenge,
  toBase64Url,
} from "@lares/relay-protocol";
import type { WebSocket as ServerSocket } from "ws";
import { WebSocketServer } from "ws";
import { forwardStream } from "./forward.js";
import type { RelayIdentity } from "./store.js";
import { MAX_RELAY_PHONES } from "./store.js";

const PAIRING_OFFER_MS = 5 * 60_000;
const HANDSHAKE_MS = 10_000;
const MAX_SESSIONS = 16;
const PING_MS = 55_000;
const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 60_000;
/** How soon a session ended elsewhere cuts a connected phone off. */
const CHECK_MS = 45_000;

export interface PhoneHostOptions {
  identity: RelayIdentity;
  relayUrl: string;
  webPort: () => number;
  /** Private IPv4 addresses of this computer, for phones on the same network. */
  lanAddresses: () => string[];
  save: (identity: RelayIdentity) => Promise<void>;
  /** The server's session id for a token it just issued. */
  sessionIdOf: (token: string) => Promise<string | null>;
  /** True only when the server says the session no longer exists, never when it cannot be asked. */
  sessionGone: (token: string) => Promise<boolean>;
  checkMs?: number;
  now?: () => number;
  /** Where the home network listener binds; null turns it off. */
  lanHost?: string | null;
  pingMs?: number;
}

interface Session {
  channel: Channel | null;
  handshake: Handshake | null;
  key: string;
  pairing: boolean;
  confirmed: boolean;
  timer: ReturnType<typeof setTimeout>;
  send: (data: Uint8Array) => void;
  close: () => void;
}

const isHomeAddress = (address: string) =>
  /^(?:::ffff:)?(?:127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(address) ||
  address === "::1";

export class PhoneHost {
  readonly roomId: string;
  private readonly sessions = new Set<Session>();
  private readonly peers = new Map<number, Session>();
  private offer: { secret: Uint8Array; expiresAt: number } | null = null;
  private relay: WebSocket | null = null;
  private listener: WebSocketServer | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private ping: ReturnType<typeof setInterval> | undefined;
  private checks: ReturnType<typeof setInterval> | undefined;
  private delay = RETRY_MIN_MS;
  private stopped = false;
  private heard = 0;
  relayConnected = false;

  constructor(private readonly options: PhoneHostOptions) {
    this.roomId = roomIdFor(roomPublicKey(options.identity.roomSecret));
  }

  private now() {
    return this.options.now?.() ?? Date.now();
  }

  async start(): Promise<void> {
    if (this.options.lanHost !== null) await this.listen();
    this.connectRelay();
    this.checks = setInterval(() => {
      const connected = new Set(
        [...this.sessions].filter((s) => s.confirmed && !s.pairing).map((s) => s.key),
      );
      for (const key of connected) void this.check(key);
    }, this.options.checkMs ?? CHECK_MS);
  }

  /** A session ended from a browser, by a password reset or on the server takes the key with it. */
  private async check(key: string) {
    const find = () => this.options.identity.phones.find((phone) => phone.key === key);
    const phone = find();
    if (!phone) return;
    const { sessionId, token } = phone;
    if (!(await this.options.sessionGone(token))) return;
    // A password change on the phone may have given it a new session while the server was asked.
    if (this.stopped || find()?.token !== token) return;
    await bestEffort("revoke a phone whose session ended", this.revoke(sessionId));
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    clearInterval(this.ping);
    clearInterval(this.checks);
    this.offer = null;
    for (const session of [...this.sessions]) this.end(session);
    this.relay?.close();
    this.relay = null;
    this.relayConnected = false;
    for (const client of this.listener?.clients ?? []) client.terminate();
    this.listener?.close();
    this.listener = null;
  }

  /** What the QR code carries. Each new code replaces the last one, and it works once. */
  offerPairing(): PairingComputer {
    const secret = new Uint8Array(randomBytes(32));
    this.offer = { secret, expiresAt: this.now() + PAIRING_OFFER_MS };
    const { identity, relayUrl } = this.options;
    return {
      relayUrl,
      roomId: this.roomId,
      key: toBase64Url(keyPairFromSecret(identity.noiseSecret).publicKey),
      secret: toBase64Url(secret),
      lan: this.lan(),
    };
  }

  private lan(): string[] {
    const port = this.options.identity.lanPort;
    return this.listener ? this.options.lanAddresses().map((ip) => `${ip}:${port}`) : [];
  }

  /** Cuts the phone off now and forgets its key; without a session, every phone. */
  async revoke(sessionId?: string): Promise<void> {
    const { identity } = this.options;
    const gone = identity.phones.filter((phone) => !sessionId || phone.sessionId === sessionId);
    identity.phones = identity.phones.filter((phone) => !gone.includes(phone));
    const keys = new Set(gone.map((phone) => phone.key));
    if (!sessionId) this.offer = null;
    for (const session of [...this.sessions]) {
      if (!sessionId || keys.has(session.key)) this.end(session);
    }
    await this.options.save(identity);
  }

  private end(session: Session) {
    if (!this.sessions.delete(session)) return;
    clearTimeout(session.timer);
    session.channel?.close();
    session.close();
  }

  private session(send: (data: Uint8Array) => void, close: () => void): Session | null {
    if (this.sessions.size >= MAX_SESSIONS) {
      close();
      return null;
    }
    const session: Session = {
      channel: null,
      handshake: null,
      key: "",
      pairing: false,
      confirmed: false,
      timer: setTimeout(() => this.end(session), HANDSHAKE_MS),
      send,
      close,
    };
    this.sessions.add(session);
    return session;
  }

  private receive(session: Session, data: Uint8Array) {
    if (!this.sessions.has(session)) return;
    if (data.length > MAX_WIRE_MESSAGE) return this.end(session);
    if (session.channel) return session.channel.receive(data);
    try {
      this.handshake(session, data);
    } catch {
      this.end(session);
    }
  }

  private handshake(session: Session, data: Uint8Array) {
    const pairing = data[0] === HANDSHAKE_MODE.pair;
    if (!pairing && data[0] !== HANDSHAKE_MODE.session) throw new Error("Unknown mode");
    const offer = this.offer && this.offer.expiresAt > this.now() ? this.offer : null;
    if (pairing && !offer) throw new Error("No pairing code");
    const handshake = new Handshake({
      initiator: false,
      prologue: handshakePrologue(pairing ? "pair" : "session", this.roomId),
      staticKey: keyPairFromSecret(this.options.identity.noiseSecret),
      ...(pairing ? { psk: pairingPsk(offer!.secret) } : {}),
      random: (length) => new Uint8Array(randomBytes(length)),
    });
    handshake.readMessage(data.slice(1));
    session.key = toBase64Url(handshake.remoteStaticKey!);
    session.pairing = pairing;
    if (!pairing && !this.options.identity.phones.some((phone) => phone.key === session.key)) {
      throw new Error("Unknown phone");
    }
    session.send(handshake.writeMessage());
    const { send, receive } = handshake.result!;
    const channel: Channel = new Channel({
      send,
      receive,
      transmit: (message) => session.send(message),
      close: () => this.end(session),
      onNote: () => {
        if (session.confirmed) return;
        // The phone holds the keys, so this is not a replay. A code is spent here.
        if (pairing) {
          if (this.offer !== offer) return this.end(session);
          this.offer = null;
        }
        session.confirmed = true;
        clearTimeout(session.timer);
        // A phone that never finishes pairing is not kept.
        if (pairing) session.timer = setTimeout(() => this.end(session), 60_000);
        channel.note({ lan: this.lan() });
        if (!pairing) void this.check(session.key);
      },
      onStream: (stream) => {
        if (!session.confirmed) return stream.reset();
        void forwardStream(stream, {
          port: this.options.webPort,
          pairing: () => session.pairing,
          onResponse: (path, status, headers) => this.answered(session, path, status, headers),
        });
      },
    });
    session.channel = channel;
  }

  private async answered(
    session: Session,
    path: string,
    status: number,
    headers: Record<string, string | string[] | undefined>,
  ) {
    const header = headers["set-auth-token"];
    const ok = status >= 200 && status < 300;
    if (session.pairing) {
      if (path !== PAIRING_EXCHANGE_PATH || !ok) return;
    } else if (!ok || typeof header !== "string") return;
    const token = typeof header === "string" ? decodeURIComponent(header) : "";
    const sessionId = token ? await this.options.sessionIdOf(token) : null;
    if (!sessionId || !this.sessions.has(session)) throw new Error("Could not enrol the phone");
    const { identity } = this.options;
    identity.phones = [
      ...identity.phones.filter((phone) => phone.key !== session.key),
      { key: session.key, sessionId, token },
    ].slice(-MAX_RELAY_PHONES);
    await this.options.save(identity);
    if (session.pairing) {
      session.pairing = false;
      clearTimeout(session.timer);
    }
  }

  private async listen() {
    const open = (port: number) =>
      new Promise<WebSocketServer>((resolve, reject) => {
        const server = new WebSocketServer({
          host: this.options.lanHost ?? "0.0.0.0",
          port,
          maxPayload: MAX_WIRE_MESSAGE,
          perMessageDeflate: false,
        });
        server.once("error", reject);
        server.once("listening", () => resolve(server));
      });
    const { identity } = this.options;
    try {
      // The same port again keeps the addresses phones remember; another one if it is taken.
      this.listener = await open(identity.lanPort).catch(() => open(0));
    } catch {
      return;
    }
    const address = this.listener.address();
    if (typeof address === "object" && address && address.port !== identity.lanPort) {
      identity.lanPort = address.port;
      await this.options.save(identity);
    }
    this.listener.on("error", () => undefined);
    this.listener.on("connection", (socket: ServerSocket, request) => {
      // Its own limit, so a noisy device on the network cannot crowd out phones on the relay.
      const crowded = (this.listener?.clients.size ?? 0) > MAX_SESSIONS / 2;
      if (crowded || !isHomeAddress(request.socket.remoteAddress ?? "")) return socket.terminate();
      const session = this.session(
        (data) => socket.send(data),
        () => socket.close(),
      );
      if (!session) return;
      socket.on("message", (data: Buffer, binary) => {
        if (binary) this.receive(session, new Uint8Array(data));
        else if (data.toString() === "ping") socket.send("pong");
      });
      socket.on("error", () => socket.terminate());
      socket.on("close", () => this.end(session));
    });
  }

  /** Also used after sleep, when the old connection may be dead without saying so. */
  reconnect() {
    if (this.stopped) return;
    this.delay = RETRY_MIN_MS;
    this.disconnected(this.relay);
    this.connectRelay();
  }

  private disconnected(socket: WebSocket | null) {
    if (!socket || this.relay !== socket) return;
    this.relay = null;
    this.relayConnected = false;
    clearInterval(this.ping);
    clearTimeout(this.retry);
    for (const [peer, session] of this.peers) {
      this.peers.delete(peer);
      this.end(session);
    }
    socket.close();
  }

  private connectRelay() {
    if (this.stopped || this.relay) return;
    clearTimeout(this.retry);
    const socket = new WebSocket(`${this.options.relayUrl}/v1/rooms/${this.roomId}/computer`);
    socket.binaryType = "arraybuffer";
    this.relay = socket;
    this.heard = this.now();
    const lost = () => {
      if (this.relay !== socket) return;
      this.disconnected(socket);
      if (this.stopped) return;
      this.retry = setTimeout(() => this.connectRelay(), this.delay * (1 + Math.random() / 2));
      this.delay = Math.min(this.delay * 2, RETRY_MAX_MS);
    };
    const pingMs = this.options.pingMs ?? PING_MS;
    this.ping = setInterval(() => {
      // Answered by the relay without waking the room; silence means the link is dead.
      if (this.now() - this.heard > pingMs * 2) lost();
      else if (socket.readyState === WebSocket.OPEN) socket.send("ping");
    }, pingMs);
    socket.onclose = lost;
    socket.onerror = lost;
    socket.onmessage = ({ data }) => {
      if (this.relay !== socket) return;
      this.heard = this.now();
      if (typeof data === "string") this.control(socket, data);
      else this.fromPeer(new Uint8Array(data as ArrayBuffer));
    };
  }

  private control(socket: WebSocket, data: string) {
    if (data === "pong") return;
    let message: { t?: unknown; nonce?: unknown; peer?: unknown };
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    const { t, nonce, peer } = message;
    if (t === "refused") {
      // Closing it here starts the usual backoff.
      socket.onclose?.(new CloseEvent("close"));
    } else if (t === "challenge" && typeof nonce === "string") {
      const { roomSecret } = this.options.identity;
      socket.send(JSON.stringify(signRoomChallenge(roomSecret, this.roomId, nonce)));
    } else if (t === "ready") {
      this.relayConnected = true;
      this.delay = RETRY_MIN_MS;
    } else if (t === "open" && typeof peer === "number") {
      const session = this.session(
        (bytes) => {
          const framed = new Uint8Array(4 + bytes.length);
          new DataView(framed.buffer).setUint32(0, peer);
          framed.set(bytes, 4);
          if (this.relay === socket && socket.readyState === WebSocket.OPEN) socket.send(framed);
        },
        () => {
          if (!this.peers.delete(peer)) return;
          if (this.relay === socket && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ t: "drop", peer }));
          }
        },
      );
      if (session) this.peers.set(peer, session);
      else socket.send(JSON.stringify({ t: "drop", peer }));
    } else if (t === "close" && typeof peer === "number") {
      const session = this.peers.get(peer);
      this.peers.delete(peer);
      if (session) this.end(session);
    }
  }

  private fromPeer(data: Uint8Array) {
    if (data.length < 4) return;
    const session = this.peers.get(new DataView(data.buffer).getUint32(0));
    if (session) this.receive(session, data.subarray(4));
  }
}
