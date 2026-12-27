/** What travels inside the encrypted channel: many requests sharing one connection. */
export const FRAME = { head: 1, data: 2, end: 3, reset: 4, window: 5, note: 6 } as const;
export type FrameType = (typeof FRAME)[keyof typeof FRAME];

export interface Frame {
  type: FrameType;
  stream: number;
  payload: Uint8Array;
}

const HEADER = 7;
/** Plaintext of one Noise message, which may carry several frames. */
export const MAX_BATCH_BYTES = 48 * 1024;
export const MAX_CHUNK_BYTES = 16 * 1024;
/** Unread bytes a stream may have on the way, so one slow reader cannot fill memory. */
export const STREAM_WINDOW = 256 * 1024;

export function encodeFrame({ type, stream, payload }: Frame): Uint8Array {
  const out = new Uint8Array(HEADER + payload.length);
  const view = new DataView(out.buffer);
  view.setUint8(0, type);
  view.setUint32(1, stream);
  view.setUint16(5, payload.length);
  out.set(payload, HEADER);
  return out;
}

export function decodeFrames(batch: Uint8Array): Frame[] {
  const view = new DataView(batch.buffer, batch.byteOffset, batch.byteLength);
  const frames: Frame[] = [];
  let offset = 0;
  while (offset < batch.length) {
    if (offset + HEADER > batch.length) throw new Error("Truncated frame");
    const type = view.getUint8(offset) as FrameType;
    const stream = view.getUint32(offset + 1);
    const length = view.getUint16(offset + 5);
    const end = offset + HEADER + length;
    if (end > batch.length || type < FRAME.head || type > FRAME.note) {
      throw new Error("Invalid frame");
    }
    frames.push({ type, stream, payload: batch.slice(offset + HEADER, end) });
    offset = end;
  }
  return frames;
}
