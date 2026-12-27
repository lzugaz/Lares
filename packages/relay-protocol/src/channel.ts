import type { Frame } from "./frames.js";
import {
  decodeFrames,
  encodeFrame,
  FRAME,
  MAX_BATCH_BYTES,
  MAX_CHUNK_BYTES,
  STREAM_WINDOW,
} from "./frames.js";
import type { CipherState } from "./noise.js";

export const MAX_STREAMS = 64;
const MAX_HEAD_BYTES = 16 * 1024;
/** Small writes (a streaming reply) wait this long to share one message with their neighbours. */
export const BATCH_MS = 30;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class ChannelClosedError extends Error {
  constructor(reason = "Connection closed") {
    super(reason);
    this.name = "ChannelClosedError";
  }
}

interface Waiter {
  resolve: () => void;
}

export class Stream {
  private readonly chunks: Uint8Array[] = [];
  private receiveWindow = STREAM_WINDOW;
  private sendWindow = STREAM_WINDOW;
  private waiters: Waiter[] = [];
  private headValue: unknown;
  private hasHead = false;
  private remoteEnded = false;
  private localEnded = false;
  error: Error | null = null;
  private readonly closeListeners: (() => void)[] = [];

  constructor(
    readonly id: number,
    private readonly channel: Channel,
  ) {}

  onClose(listener: () => void) {
    this.closeListeners.push(listener);
  }

  private wake() {
    const waiting = this.waiters;
    this.waiters = [];
    for (const waiter of waiting) waiter.resolve();
  }

  private changed() {
    return new Promise<void>((resolve) => this.waiters.push({ resolve }));
  }

  private closeIfDone() {
    if (!this.error && !(this.remoteEnded && this.localEnded)) return;
    this.channel.forget(this.id);
    for (const listener of this.closeListeners.splice(0)) listener();
  }

  sendHead(head: unknown) {
    const payload = encoder.encode(JSON.stringify(head));
    if (payload.length > MAX_HEAD_BYTES) throw new Error("Request headers too large");
    this.channel.queue({ type: FRAME.head, stream: this.id, payload });
  }

  async head(): Promise<unknown> {
    while (!this.hasHead) {
      if (this.error) throw this.error;
      if (this.remoteEnded) throw new ChannelClosedError("No response");
      await this.changed();
    }
    return this.headValue;
  }

  async write(data: Uint8Array): Promise<void> {
    let offset = 0;
    while (offset < data.length) {
      if (this.error) throw this.error;
      if (this.sendWindow <= 0) {
        await this.changed();
        continue;
      }
      const length = Math.min(data.length - offset, MAX_CHUNK_BYTES, this.sendWindow);
      this.sendWindow -= length;
      this.channel.queue({
        type: FRAME.data,
        stream: this.id,
        payload: data.slice(offset, offset + length),
      });
      offset += length;
    }
  }

  end() {
    if (this.error || this.localEnded) return;
    this.localEnded = true;
    this.channel.queue({ type: FRAME.end, stream: this.id, payload: new Uint8Array() });
    this.closeIfDone();
  }

  /** Next piece, or null when the other side finished. A lost connection throws: never a short body. */
  async read(): Promise<Uint8Array | null> {
    for (;;) {
      if (this.error) throw this.error;
      const chunk = this.chunks.shift();
      if (chunk) {
        this.receiveWindow += chunk.length;
        const credit = new Uint8Array(4);
        new DataView(credit.buffer).setUint32(0, chunk.length);
        if (!this.remoteEnded) {
          this.channel.queue({ type: FRAME.window, stream: this.id, payload: credit });
        }
        return chunk;
      }
      if (this.remoteEnded) return null;
      await this.changed();
    }
  }

  reset() {
    if (this.error) return;
    this.channel.queue({ type: FRAME.reset, stream: this.id, payload: new Uint8Array() });
    this.fail(new ChannelClosedError("Request canceled"));
  }

  fail(error: Error) {
    if (this.error || (this.remoteEnded && this.localEnded && this.chunks.length === 0)) return;
    this.error = error;
    this.wake();
    this.closeIfDone();
  }

  receive(frame: Frame) {
    if (frame.type === FRAME.head) {
      if (this.hasHead || frame.payload.length > MAX_HEAD_BYTES) throw new Error("Bad head");
      this.headValue = JSON.parse(decoder.decode(frame.payload));
      this.hasHead = true;
    } else if (frame.type === FRAME.data) {
      if (this.remoteEnded || frame.payload.length > this.receiveWindow) {
        throw new Error("Stream window exceeded");
      }
      this.receiveWindow -= frame.payload.length;
      this.chunks.push(frame.payload);
    } else if (frame.type === FRAME.end) {
      this.remoteEnded = true;
      this.closeIfDone();
    } else if (frame.type === FRAME.window) {
      this.sendWindow += new DataView(frame.payload.buffer).getUint32(0);
      if (this.sendWindow > STREAM_WINDOW) throw new Error("Stream window overflow");
    } else if (frame.type === FRAME.reset) {
      this.fail(new ChannelClosedError("Request canceled"));
    }
    this.wake();
  }
}

export interface ChannelOptions {
  send: CipherState;
  receive: CipherState;
  /** Puts one encrypted message on the wire, in order. */
  transmit: (message: Uint8Array) => void;
  /** Ends the connection underneath. */
  close: () => void;
  /** Present on the computer only: the phone opens streams, the computer never does. */
  onStream?: (stream: Stream) => void;
  onNote?: (note: unknown) => void;
  batchMs?: number;
}

/** One encrypted connection carrying numbered streams. Any protocol fault closes all of it. */
export class Channel {
  private readonly streams = new Map<number, Stream>();
  private outbox: Uint8Array[] = [];
  private outboxBytes = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastStreamId = 0;
  private nextStreamId = 1;
  closed = false;

  constructor(private readonly options: ChannelOptions) {}

  get streamCount() {
    return this.streams.size;
  }

  open(): Stream {
    if (this.closed) throw new ChannelClosedError();
    if (this.streams.size >= MAX_STREAMS) throw new ChannelClosedError("Too many requests");
    const stream = new Stream(this.nextStreamId++, this);
    this.streams.set(stream.id, stream);
    return stream;
  }

  forget(id: number) {
    this.streams.delete(id);
  }

  note(value: unknown) {
    this.queue({ type: FRAME.note, stream: 0, payload: encoder.encode(JSON.stringify(value)) });
  }

  queue(frame: Frame) {
    if (this.closed) return;
    const encoded = encodeFrame(frame);
    if (this.outboxBytes + encoded.length > MAX_BATCH_BYTES) this.flush();
    this.outbox.push(encoded);
    this.outboxBytes += encoded.length;
    this.timer ??= setTimeout(() => this.flush(), this.options.batchMs ?? BATCH_MS);
  }

  flush() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.closed || this.outbox.length === 0) return;
    const batch = new Uint8Array(this.outboxBytes);
    let offset = 0;
    for (const part of this.outbox) {
      batch.set(part, offset);
      offset += part.length;
    }
    this.outbox = [];
    this.outboxBytes = 0;
    try {
      this.options.transmit(this.options.send.encrypt(batch));
    } catch {
      this.close();
    }
  }

  receive(message: Uint8Array) {
    if (this.closed) return;
    try {
      for (const frame of decodeFrames(this.options.receive.decrypt(message))) {
        if (frame.type === FRAME.note) {
          this.options.onNote?.(JSON.parse(decoder.decode(frame.payload)));
          continue;
        }
        let stream = this.streams.get(frame.stream);
        // A stream opens with its head, under an id never used before on this connection.
        if (!stream && this.options.onStream && frame.type === FRAME.head) {
          if (frame.stream <= this.lastStreamId) throw new Error("Stream id reused");
          this.lastStreamId = frame.stream;
          if (this.streams.size >= MAX_STREAMS) throw new Error("Too many streams");
          stream = new Stream(frame.stream, this);
          this.streams.set(stream.id, stream);
          stream.receive(frame);
          this.options.onStream(stream);
          continue;
        }
        // Late frames of a finished or canceled stream are expected.
        stream?.receive(frame);
      }
    } catch {
      this.close();
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    for (const stream of [...this.streams.values()]) stream.fail(new ChannelClosedError());
    this.streams.clear();
    this.options.close();
  }
}
