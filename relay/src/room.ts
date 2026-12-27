/**
 * One computer's room: the computer and its phones both connect out to it, and it passes their
 * encrypted messages between them. It reads nothing inside them and keeps none of them. This file
 * knows nothing about the platform, so the Worker and the local server run the same rules.
 */
import { MAX_WIRE_MESSAGE, RELAY_CLOSE, verifyRoomAuth } from "@lares/relay-protocol";

export const LIMITS = {
  phones: 8,
  /** Computer sockets that have not proven they own the room; the oldest makes way. */
  pending: 4,
  authMs: 10_000,
  joinWindowMs: 60_000,
  computerJoins: 30,
  phoneJoins: 120,
  /** Bytes one socket may send in a budget window, which bounds what can pile up behind it. */
  budgetBytes: 32 * 1024 * 1024,
  budgetMs: 10_000,
  bufferedBytes: 4 * 1024 * 1024,
  idleMs: 60 * 60_000,
};
const PEER_PREFIX = 4;

export type SocketMeta =
  | { role: "pending"; roomId: string; nonce: string; since: number }
  | { role: "computer" }
  | { role: "phone"; peer: number }
  /** Closed by the room; whatever still arrives from it is ignored. */
  | { role: "gone" };

export interface RelaySocket {
  send(data: string | Uint8Array): void;
  close(code: number): void;
  readonly bufferedAmount?: number;
  meta(): SocketMeta;
  setMeta(meta: SocketMeta): void;
}

export interface RoomHost {
  sockets(): RelaySocket[];
  load(): Promise<JoinCount | undefined>;
  save(count: JoinCount): Promise<void>;
  /** Drops everything stored for a room nobody is in. */
  forget(): Promise<void>;
  wakeAt(time: number): Promise<void>;
  now(): number;
  random(length: number): Uint8Array;
}

export interface JoinCount {
  since: number;
  computer: number;
  phone: number;
}

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

export class Room {
  private readonly budgets = new WeakMap<RelaySocket, { since: number; bytes: number }>();

  constructor(private readonly host: RoomHost) {}

  private withRole<Role extends SocketMeta["role"]>(role: Role) {
    return this.host.sockets().filter((socket) => socket.meta().role === role);
  }

  private computer(): RelaySocket | undefined {
    return this.withRole("computer")[0];
  }

  private phone(peer: number): RelaySocket | undefined {
    return this.withRole("phone").find((socket) => {
      const meta = socket.meta();
      return meta.role === "phone" && meta.peer === peer;
    });
  }

  private drop(socket: RelaySocket, code: number) {
    socket.setMeta({ role: "gone" });
    socket.close(code);
  }

  private async allow(kind: "computer" | "phone"): Promise<boolean> {
    const now = this.host.now();
    let count = await this.host.load();
    if (!count || now - count.since >= LIMITS.joinWindowMs) {
      count = { since: now, computer: 0, phone: 0 };
    }
    const limit = kind === "computer" ? LIMITS.computerJoins : LIMITS.phoneJoins;
    if (count[kind] >= limit) return false;
    count[kind] += 1;
    await this.host.save(count);
    return true;
  }

  /**
   * A refusal at the door is also said in a message: a close sent before the platform has finished
   * opening the socket may never reach the other side.
   */
  private refuse(socket: RelaySocket, code: number) {
    socket.send(JSON.stringify({ t: "refused", code }));
    this.drop(socket, code);
  }

  /** `socket` is already one of `host.sockets()`, marked `gone` until this accepts it. */
  async join(socket: RelaySocket, kind: "computer" | "phone", roomId: string): Promise<void> {
    // A room without a computer is what a stranger guessing ids finds: it costs no storage.
    if (!this.computer()) {
      if (kind === "phone") return this.refuse(socket, RELAY_CLOSE.computerOffline);
    } else if (!(await this.allow(kind))) return this.refuse(socket, RELAY_CLOSE.busy);
    const now = this.host.now();
    if (kind === "computer") {
      const pending = this.withRole("pending");
      if (pending.length >= LIMITS.pending) this.drop(pending[0]!, RELAY_CLOSE.busy);
      const nonce = hex(this.host.random(32));
      socket.setMeta({ role: "pending", roomId, nonce, since: now });
      socket.send(JSON.stringify({ t: "challenge", nonce }));
      await this.host.wakeAt(now + LIMITS.authMs);
      return;
    }
    // Asked again: it may have left while the count was saved.
    const computer = this.computer();
    if (!computer) return this.refuse(socket, RELAY_CLOSE.computerOffline);
    if (this.withRole("phone").length >= LIMITS.phones) {
      return this.refuse(socket, RELAY_CLOSE.busy);
    }
    let peer = 0;
    while (peer === 0 || this.phone(peer)) {
      peer = new DataView(this.host.random(4).slice().buffer).getUint32(0);
    }
    socket.setMeta({ role: "phone", peer });
    computer.send(JSON.stringify({ t: "open", peer }));
  }

  private overBudget(socket: RelaySocket, size: number): boolean {
    const now = this.host.now();
    let budget = this.budgets.get(socket);
    if (!budget || now - budget.since >= LIMITS.budgetMs) {
      budget = { since: now, bytes: 0 };
      this.budgets.set(socket, budget);
    }
    budget.bytes += size;
    // The computer speaks for every phone at once.
    const allowed = LIMITS.budgetBytes * (socket.meta().role === "computer" ? LIMITS.phones : 1);
    return budget.bytes > allowed;
  }

  private forward(to: RelaySocket, data: Uint8Array) {
    if ((to.bufferedAmount ?? 0) > LIMITS.bufferedBytes) {
      this.close(to, RELAY_CLOSE.busy);
      return;
    }
    to.send(data);
  }

  message(socket: RelaySocket, data: string | Uint8Array): void {
    const meta = socket.meta();
    if (meta.role === "gone") return;
    if (data.length > MAX_WIRE_MESSAGE + PEER_PREFIX) this.close(socket, RELAY_CLOSE.tooLarge);
    else if (this.overBudget(socket, data.length)) this.close(socket, RELAY_CLOSE.busy);
    else if (meta.role === "pending") this.authenticate(socket, meta, data);
    else if (meta.role === "computer") this.fromComputer(data);
    else this.fromPhone(socket, meta.peer, data);
  }

  private fromPhone(socket: RelaySocket, peer: number, data: string | Uint8Array) {
    const computer = this.computer();
    if (!computer || typeof data === "string" || data.length > MAX_WIRE_MESSAGE) {
      this.close(socket, RELAY_CLOSE.rejected);
      return;
    }
    const framed = new Uint8Array(PEER_PREFIX + data.length);
    new DataView(framed.buffer).setUint32(0, peer);
    framed.set(data, PEER_PREFIX);
    this.forward(computer, framed);
  }

  private authenticate(
    socket: RelaySocket,
    meta: { roomId: string; nonce: string; since: number },
    data: string | Uint8Array,
  ) {
    let auth: Record<string, unknown> | undefined;
    try {
      if (typeof data === "string") auth = JSON.parse(data);
    } catch {
      auth = undefined;
    }
    if (
      !auth ||
      this.host.now() - meta.since > LIMITS.authMs ||
      !verifyRoomAuth(meta.roomId, meta.nonce, auth)
    ) {
      return this.drop(socket, RELAY_CLOSE.rejected);
    }
    // The same owner again: a restart or a new network. Its phones reconnect to the new socket.
    for (const old of this.withRole("computer")) this.drop(old, RELAY_CLOSE.replaced);
    for (const phone of this.withRole("phone")) this.drop(phone, RELAY_CLOSE.computerOffline);
    socket.setMeta({ role: "computer" });
    socket.send(JSON.stringify({ t: "ready" }));
  }

  private fromComputer(data: string | Uint8Array) {
    if (typeof data === "string") {
      try {
        const message = JSON.parse(data) as { t?: unknown; peer?: unknown };
        if (message.t === "drop" && typeof message.peer === "number") {
          const phone = this.phone(message.peer);
          if (phone) this.drop(phone, RELAY_CLOSE.rejected);
        }
      } catch {
        // Nothing else is meaningful from the computer.
      }
      return;
    }
    if (data.length < PEER_PREFIX) return;
    const peer = new DataView(data.buffer, data.byteOffset).getUint32(0);
    const phone = this.phone(peer);
    if (phone) this.forward(phone, data.subarray(PEER_PREFIX));
  }

  private close(socket: RelaySocket, code: number) {
    this.closed(socket);
    socket.close(code);
  }

  /** Tells the other side that `socket` is gone. Safe to call more than once. */
  closed(socket: RelaySocket): void {
    const meta = socket.meta();
    socket.setMeta({ role: "gone" });
    if (meta.role === "phone") {
      this.computer()?.send(JSON.stringify({ t: "close", peer: meta.peer }));
    } else if (meta.role === "computer") {
      for (const phone of this.withRole("phone")) this.drop(phone, RELAY_CLOSE.computerOffline);
    }
  }

  async wake(): Promise<void> {
    const now = this.host.now();
    for (const socket of this.withRole("pending")) {
      const meta = socket.meta();
      if (meta.role === "pending" && now - meta.since >= LIMITS.authMs) {
        this.drop(socket, RELAY_CLOSE.rejected);
      }
    }
    const open = this.host.sockets().some((socket) => socket.meta().role !== "gone");
    if (!open) return this.host.forget();
    await this.host.wakeAt(now + LIMITS.idleMs);
  }
}
