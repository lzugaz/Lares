import { SCREEN_SHARE_FRAME_TTL_MS, SCREEN_SHARE_FRAMES_HELD } from "./screen-share-frames.js";

export interface HeldScreenFrame {
  data: Uint8Array;
  mimeType: "image/jpeg";
  at: number;
}

/**
 * The newest few frames of each share, in memory only. Nothing here is written anywhere: a
 * frame leaves when it ages out, is pushed out by a newer one, or the share stops.
 */
export function createScreenFrameHold(options: { now?: () => number } = {}) {
  const now = options.now ?? Date.now;
  const held = new Map<string, HeldScreenFrame[]>();
  const sharing = new Set<string>();
  const fresh = (key: string) => {
    const frames = (held.get(key) ?? []).filter(
      (frame) => now() - frame.at <= SCREEN_SHARE_FRAME_TTL_MS,
    );
    if (frames.length) held.set(key, frames);
    else held.delete(key);
    return frames;
  };
  return {
    begin(key: string) {
      sharing.add(key);
    },
    /** A frame counts only while its share is on, so a late one after Stop is dropped. */
    add(key: string, data: Uint8Array): boolean {
      if (!sharing.has(key)) return false;
      held.set(
        key,
        [...fresh(key), { data, mimeType: "image/jpeg" as const, at: now() }].slice(
          -SCREEN_SHARE_FRAMES_HELD,
        ),
      );
      return true;
    },
    /** Up to `count` of the newest frames, oldest first. */
    latest(key: string, count = SCREEN_SHARE_FRAMES_HELD): HeldScreenFrame[] {
      return fresh(key).slice(-count);
    },
    /** Stops the share and forgets its frames. */
    clear(key: string) {
      sharing.delete(key);
      held.delete(key);
    },
  };
}
