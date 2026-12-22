/** What a shared screen sends: how often, how big, and how a change is told from noise. */
export const SCREEN_SHARE_MIN_INTERVAL_MS = 2_000;
export const SCREEN_SHARE_MAX_LONG_EDGE = 1280;
export const SCREEN_SHARE_JPEG_QUALITY = 0.6;
/** Frames the server keeps per person and chat, newest last, for a little motion context. */
export const SCREEN_SHARE_FRAMES_HELD = 3;
/** A frame this old is not what the screen shows now. */
export const SCREEN_SHARE_FRAME_TTL_MS = 60_000;
/** A still screen is sent again this often, so the server's copy never ages out. */
const SCREEN_SHARE_KEEPALIVE_MS = SCREEN_SHARE_FRAME_TTL_MS / 2;
/** A signature is a grayscale thumbnail this many pixels on a side. */
export const SCREEN_SHARE_SIGNATURE_SIDE = 24;
/** Mean brightness change, 0 to 1, that counts as the screen having changed. */
const SCREEN_SHARE_CHANGE_THRESHOLD = 0.012;

/** Brightness of each cell of an RGBA picture, averaged down to a small grid. */
export function frameSignature(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  side = SCREEN_SHARE_SIGNATURE_SIDE,
): Uint8Array {
  const sums = new Float64Array(side * side);
  const counts = new Uint32Array(side * side);
  for (let y = 0; y < height; y += 1) {
    const row = Math.min(side - 1, Math.floor((y * side) / height));
    for (let x = 0; x < width; x += 1) {
      const cell = row * side + Math.min(side - 1, Math.floor((x * side) / width));
      const at = (y * width + x) * 4;
      sums[cell] =
        (sums[cell] ?? 0) +
        0.299 * (rgba[at] ?? 0) +
        0.587 * (rgba[at + 1] ?? 0) +
        0.114 * (rgba[at + 2] ?? 0);
      counts[cell] = (counts[cell] ?? 0) + 1;
    }
  }
  return Uint8Array.from(sums, (sum, cell) => Math.round(sum / Math.max(1, counts[cell] ?? 1)));
}

/** Mean absolute brightness difference between two signatures, from 0 (same) to 1. */
export function signatureChange(previous: Uint8Array, next: Uint8Array): number {
  if (previous.length !== next.length || next.length === 0) return 1;
  let total = 0;
  for (let index = 0; index < next.length; index += 1)
    total += Math.abs((previous[index] ?? 0) - (next[index] ?? 0));
  return total / (next.length * 255);
}

/**
 * Decides which captures to send: the first one, then only those that changed meaningfully,
 * never closer together than the interval. A capture that is skipped does not move the
 * baseline, so slow drift still adds up to a change.
 */
export function createFrameThrottle(options: { minIntervalMs?: number; threshold?: number } = {}) {
  const minIntervalMs = options.minIntervalMs ?? SCREEN_SHARE_MIN_INTERVAL_MS;
  const threshold = options.threshold ?? SCREEN_SHARE_CHANGE_THRESHOLD;
  let sent: Uint8Array | undefined;
  let sentAt = Number.NEGATIVE_INFINITY;
  return {
    shouldSend(signature: Uint8Array, now: number): boolean {
      if (now - sentAt < minIntervalMs) return false;
      if (
        sent &&
        signatureChange(sent, signature) < threshold &&
        now - sentAt < SCREEN_SHARE_KEEPALIVE_MS
      )
        return false;
      sent = signature;
      sentAt = now;
      return true;
    },
    reset() {
      sent = undefined;
      sentAt = Number.NEGATIVE_INFINITY;
    },
  };
}

/** The size a capture is scaled to so its long edge fits, never enlarging it. */
export function fitScreenFrame(
  width: number,
  height: number,
  longEdge = SCREEN_SHARE_MAX_LONG_EDGE,
): { width: number; height: number } {
  const scale = Math.min(1, longEdge / Math.max(width, height, 1));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
