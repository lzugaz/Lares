import type { DesktopLiveControl } from "@lares/contracts";

/** A pointer that drifts less than this, in screen points, was not moved on purpose. */
const MOVED_POINTS = 8;
/** A second Esc inside this ends Live. */
const DOUBLE_ESCAPE_MS = 600;
/** Input right after the bot's own action or a tap on the bar is not the person taking over. */
export const LIVE_INPUT_GRACE_MS = 1_500;

interface InputSample {
  cursor: { x: number; y: number };
  /** Whole seconds since the system last saw input. */
  idleSeconds: number;
}

/**
 * Decides when the person has taken their computer back. The screen driver leaves the pointer
 * alone, so any real pointer movement is theirs; typing shows only as system input while the
 * bot is not acting.
 */
export function createTakeover(options: {
  now?: () => number;
  onControl: (control: DesktopLiveControl) => void;
}) {
  const now = options.now ?? Date.now;
  let working = false;
  let paused = false;
  let baseline: InputSample["cursor"] | undefined;
  let graceUntil = 0;
  let acting = 0;
  let escapedAt = Number.NEGATIVE_INFINITY;

  function pause() {
    if (paused) return;
    paused = true;
    options.onControl("paused");
  }

  return {
    paused: () => paused,
    /** A new request or an approval: the bot may act again, from where the pointer is now. */
    setWorking(active: boolean) {
      working = active;
      paused = false;
      baseline = undefined;
      graceUntil = now() + LIVE_INPUT_GRACE_MS;
    },
    sample({ cursor, idleSeconds }: InputSample) {
      if (!working || paused) return;
      const moved =
        baseline !== undefined &&
        Math.hypot(cursor.x - baseline.x, cursor.y - baseline.y) > MOVED_POINTS;
      baseline ??= cursor;
      const typed = idleSeconds === 0 && acting === 0 && now() >= graceUntil;
      if (moved || typed) pause();
    },
    /** Wraps the bot's own input, so it is not mistaken for the person's. */
    async during<T>(action: () => Promise<T>): Promise<T> {
      acting += 1;
      try {
        return await action();
      } finally {
        acting -= 1;
        graceUntil = now() + LIVE_INPUT_GRACE_MS;
      }
    },
    escape() {
      const at = now();
      if (at - escapedAt <= DOUBLE_ESCAPE_MS) {
        paused = true;
        options.onControl("stop");
      } else {
        pause();
      }
      escapedAt = at;
    },
  };
}
export type Takeover = ReturnType<typeof createTakeover>;
