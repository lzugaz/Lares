/**
 * The phone's side: one computer, reached directly on the home network when that works and through
 * the relay when it does not. Both carry the same end-to-end encrypted channel, so which path a
 * request took changes nothing about who can read or send it.
 */
import { Channel, ChannelClosedError } from "./channel.js";
import { fetchOverStream } from "./http.js";
import type { KeyPair, RandomBytes } from "./noise.js";
import { Handshake } from "./noise.js";
import { paced } from "./pace.js";
import {
  HANDSHAKE_MODE,
  handshakePrologue,
  MAX_WIRE_MESSAGE,
  pairingPsk,
  RELAY_CLOSE,
} from "./wire.js";

type ComputerPath = "direct" | "relay";
export type ComputerConnectionState =
  | "idle"
  | ComputerPath
  | "computer-offline"
  | "relay-unavailable";

/** The part of the platform WebSocket used here. */
export interface WireSocket {
  binaryType: string;
  onopen: ((event: never) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  onerror: ((event: never) => void) | null;
  send(data: string | Uint8Array): void;
  close(code?: number): void;
}

export interface ComputerTarget {
  relayUrl: string;
  roomId: string;
  /** The computer's long-term public key, pinned from the pairing code. */
  computerKey: Uint8Array;
  /** `host:port` addresses on the home network, newest first. */
  lan: readonly string[];
}

export interface ComputerConnectionOptions {
  target: ComputerTarget;
  phoneKey: KeyPair;
  random: RandomBytes;
  socket: (url: string) => WireSocket;
  /** Present only while pairing: the one-time secret from the QR code. */
  pairingSecret?: Uint8Array;
  onState?: (state: ComputerConnectionState) => void;
  /** The computer's current home network addresses, to remember for next time. */
  onAddresses?: (lan: string[]) => void;
  timings?: Partial<typeof TIMINGS>;
}

const TIMINGS = {
  directMs: 1_500,
  relayMs: 10_000,
  /** How often a request made over the relay looks for the home network again. */
  directRetryMs: 30_000,
  pingMs: 25_000,
  probeMs: 4_000,
};

interface Link {
  path: ComputerPath;
  channel: Channel;
  socket: WireSocket;
  lastHeard: number;
  ping: ReturnType<typeof setInterval>;
}

/** The relay's answer when it will not let a phone in. */
function refusal(text: string): number | undefined {
  try {
    const message = JSON.parse(text) as { t?: unknown; code?: unknown };
    return message.t === "refused" && typeof message.code === "number" ? message.code : undefined;
  } catch {
    return undefined;
  }
}

const LAN_ADDRESS = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/;

export class ComputerConnection {
  state: ComputerConnectionState = "idle";
  private link: Link | null = null;
  private connecting: Promise<Link> | null = null;
  private lan: readonly string[];
  private lastDirectAttempt = 0;
  private stopped = false;
  private readonly timings: typeof TIMINGS;
  private pairingSecret: Uint8Array | undefined;

  constructor(private readonly options: ComputerConnectionOptions) {
    this.lan = options.target.lan;
    this.timings = { ...TIMINGS, ...options.timings };
    this.pairingSecret = options.pairingSecret;
  }

  /** The code is spent: later connections are those of an enrolled phone. */
  paired() {
    this.pairingSecret = undefined;
  }

  private setState(state: ComputerConnectionState) {
    if (this.state === state) return;
    this.state = state;
    this.options.onState?.(state);
  }

  async fetch(url: URL, init?: RequestInit): Promise<Response> {
    let link: Link;
    try {
      link = await this.connected();
    } catch (error) {
      throw new TypeError("Network request failed", { cause: error });
    }
    if (link.path === "relay") void this.returnToDirect();
    return fetchOverStream(link.channel.open(), url, init);
  }

  private async connected(): Promise<Link> {
    if (this.stopped) throw new ChannelClosedError();
    if (this.link && !this.link.channel.closed) return this.link;
    this.connecting ??= this.connect().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async connect(): Promise<Link> {
    const direct = await this.tryDirect();
    if (direct) return this.use(direct);
    const { relayUrl, roomId } = this.options.target;
    try {
      return this.use(
        await this.dial("relay", `${relayUrl}/v1/rooms/${roomId}/phone`, this.timings.relayMs),
      );
    } catch (error) {
      const offline = (error as { code?: unknown }).code === RELAY_CLOSE.computerOffline;
      this.setState(offline ? "computer-offline" : "relay-unavailable");
      throw error;
    }
  }

  private async tryDirect(): Promise<Link | null> {
    this.lastDirectAttempt = Date.now();
    for (const address of this.lan.slice(0, 3)) {
      if (!LAN_ADDRESS.test(address)) continue;
      try {
        return await this.dial("direct", `ws://${address}/`, this.timings.directMs);
      } catch {
        // Not at home, or the address changed: the next one, then the relay.
      }
    }
    return null;
  }

  private async returnToDirect() {
    if (Date.now() - this.lastDirectAttempt < this.timings.directRetryMs) return;
    const direct = await this.tryDirect();
    if (!direct) return;
    const old = this.link;
    if (this.stopped || old?.path === "direct") {
      direct.channel.close();
      return;
    }
    this.use(direct);
    // Requests already on the relay finish there.
    if (old) this.retire(old);
  }

  private retire(link: Link) {
    if (link.channel.closed) return;
    if (link.channel.streamCount === 0) link.channel.close();
    else setTimeout(() => this.retire(link), 1_000);
  }

  private use(link: Link): Link {
    if (this.stopped) {
      link.channel.close();
      throw new ChannelClosedError();
    }
    this.link = link;
    this.setState(link.path);
    return link;
  }

  private dial(path: ComputerPath, url: string, timeoutMs: number): Promise<Link> {
    const { target, phoneKey, random } = this.options;
    const pairingSecret = this.pairingSecret;
    const mode = pairingSecret ? "pair" : "session";
    const handshake = new Handshake({
      initiator: true,
      prologue: handshakePrologue(mode, target.roomId),
      staticKey: phoneKey,
      remoteStatic: target.computerKey,
      ...(pairingSecret ? { psk: pairingPsk(pairingSecret) } : {}),
      random,
    });
    return new Promise((resolve, reject) => {
      const socket = this.options.socket(url);
      socket.binaryType = "arraybuffer";
      let link: Link | null = null;
      const timer = setTimeout(() => fail(0), timeoutMs);
      const fail = (code: number) => {
        clearTimeout(timer);
        socket.onclose = null;
        socket.onmessage = null;
        socket.close();
        reject(Object.assign(new ChannelClosedError("Could not connect"), { code }));
      };
      socket.onerror = () => undefined;
      socket.onopen = () => {
        const first = handshake.writeMessage();
        const hello = new Uint8Array(first.length + 1);
        hello[0] = HANDSHAKE_MODE[mode];
        hello.set(first, 1);
        socket.send(hello);
      };
      socket.onclose = (event) => {
        if (!link) return fail(event.code);
        this.drop(link);
      };
      socket.onmessage = ({ data }) => {
        if (link) link.lastHeard = Date.now();
        if (!link && typeof data === "string") {
          const code = refusal(data);
          if (code) return fail(code);
        }
        if (!(data instanceof ArrayBuffer) || data.byteLength > MAX_WIRE_MESSAGE) return;
        const message = new Uint8Array(data);
        if (link) return link.channel.receive(message);
        try {
          handshake.readMessage(message);
        } catch {
          // Someone else answered: not the computer this phone paired with.
          return fail(RELAY_CLOSE.rejected);
        }
        clearTimeout(timer);
        const { send, receive } = handshake.result!;
        const pace = path === "relay" ? paced((bytes) => socket.send(bytes)) : null;
        const channel = new Channel({
          send,
          receive,
          transmit: pace ? pace.send : (bytes) => socket.send(bytes),
          close: () => {
            pace?.stop();
            socket.close();
            if (link) this.drop(link);
          },
          onNote: (note) => this.note(note),
        });
        const opened: Link = {
          path,
          channel,
          socket,
          lastHeard: Date.now(),
          ping: setInterval(() => this.ping(opened), this.timings.pingMs),
        };
        link = opened;
        // The first encrypted message proves to the computer that this handshake is not a replay.
        channel.note({ hello: true });
        channel.flush();
        resolve(opened);
      };
    });
  }

  private note(note: unknown) {
    const lan = (note as { lan?: unknown } | null)?.lan;
    // An empty list says nothing about where the computer will be next time.
    if (!Array.isArray(lan) || lan.length === 0) return;
    this.lan = lan.filter((entry): entry is string => typeof entry === "string").slice(0, 3);
    this.options.onAddresses?.([...this.lan]);
  }

  /** Only while something is waiting: an idle connection costs the relay nothing. */
  private ping(link: Link) {
    if (link.channel.streamCount === 0) return;
    if (Date.now() - link.lastHeard > this.timings.pingMs * 2) link.channel.close();
    else link.socket.send("ping");
  }

  /** After the network changed or the app woke: keep the connection only if it still answers. */
  probe() {
    const link = this.link;
    this.lastDirectAttempt = 0;
    if (!link) return;
    const before = Date.now();
    link.socket.send("ping");
    setTimeout(() => {
      if (link.lastHeard < before) link.channel.close();
    }, this.timings.probeMs);
  }

  private drop(link: Link) {
    clearInterval(link.ping);
    link.channel.close();
    if (this.link !== link) return;
    this.link = null;
    this.setState("idle");
  }

  close() {
    this.stopped = true;
    this.link?.channel.close();
    this.link = null;
  }
}
