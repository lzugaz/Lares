import type { DesktopLiveControl } from "@lares/contracts";

/** A pointer that drifts less than this, in screen points, was not moved on purpose. */
const MOVED_POINTS = 8;
/** A second Esc inside this ends Live. */
const DOUBLE_ESCAPE_MS = 600;
/** Input right after the bot's own action or a tap on the bar is not the person taking over. */
export const LIVE_INPUT_GRACE_MS = 1_500;
/** How long their mouse and keyboard must rest before the work goes on by itself. */
export const LIVE_RESUME_MS = 1_500;

export interface InputSample {
  cursor: { x: number; y: number };
  /** Whole seconds since the system last saw input. */
  idleSeconds: number;
  /**
   * Seconds since a key press that cannot have been the bot's, which shows typing even while it
   * acts. Undefined where the system cannot tell the two apart.
   */
  keyIdleSeconds?: number;
}

/**
 * Decides when the person has taken their computer back, and when they have let go of it again.
 * A pointer that moves while the bot is not using it is theirs, as is a key pressed on their
 * keyboard. Other system input counts only while the bot is not acting.
 */
export function createTakeover(options: {
  now?: () => number;
  /** Their pointer means nothing until the bot has first used the window in front of them. */
  onceActed?: boolean;
  onControl: (control: DesktopLiveControl) => void;
}) {
  const now = options.now ?? Date.now;
  let working = false;
  let paused = false;
  let baseline: InputSample["cursor"] | undefined;
  let graceUntil = 0;
  let tapGraceUntil = 0;
  let takeovers = 0;
  let acting = 0;
  /** Actions under way that use the person's own pointer and keyboard. */
  let byHand = 0;
  let acted = false;
  /** They took over by using their computer, not by asking for a stop. */
  let resumable = false;
  let restedSince = 0;
  let escapedAt = Number.NEGATIVE_INFINITY;

  function pause(resumes: boolean) {
    if (paused) return;
    paused = true;
    resumable = resumes;
    restedSince = now();
    takeovers += 1;
    options.onControl("paused");
  }

  return {
    paused: () => paused,
    /** How often they have taken over, so work begun before the last time never resumes. */
    takeovers: () => takeovers,
    /** A new request or an approval lets the bot act again, from where the pointer is now. */
    setWorking(active: boolean) {
      working = active;
      if (active) {
        paused = resumable = false;
        acted = false;
      }
      baseline = undefined;
      graceUntil = tapGraceUntil = now() + LIVE_INPUT_GRACE_MS;
    },
    sample({ cursor, idleSeconds, keyIdleSeconds }: InputSample) {
      if (paused && resumable) {
        const busy = idleSeconds === 0 || cursor.x !== baseline?.x || cursor.y !== baseline?.y;
        baseline = cursor;
        if (busy) restedSince = now();
        else if (now() - restedSince >= LIVE_RESUME_MS) {
          resumable = false;
          options.onControl("resumed");
        }
        return;
      }
      if (!working || paused || byHand || (options.onceActed && !acted)) return;
      const moved =
        baseline !== undefined &&
        Math.hypot(cursor.x - baseline.x, cursor.y - baseline.y) > MOVED_POINTS;
      baseline ??= cursor;
      const at = now();
      const keyed =
        keyIdleSeconds !== undefined &&
        keyIdleSeconds < 1 &&
        at - keyIdleSeconds * 1000 >= tapGraceUntil;
      const typed = idleSeconds === 0 && acting === 0 && at >= graceUntil;
      if (moved || keyed || typed) pause(true);
    },
    /** Wraps the bot's own input, so it is not mistaken for the person's. */
    async during<T>(action: () => Promise<T>, { hands = false } = {}): Promise<T> {
      acting += 1;
      if (hands) byHand += 1;
      acted = true;
      try {
        return await action();
      } finally {
        acting -= 1;
        if (hands) {
          byHand -= 1;
          // The pointer is wherever the bot left it.
          baseline = undefined;
        }
        graceUntil = now() + LIVE_INPUT_GRACE_MS;
      }
    },
    escape() {
      const at = now();
      resumable = false;
      if (at - escapedAt <= DOUBLE_ESCAPE_MS) {
        paused = true;
        takeovers += 1;
        options.onControl("stop");
      } else {
        pause(false);
      }
      escapedAt = at;
    },
  };
}
export type Takeover = ReturnType<typeof createTakeover>;
