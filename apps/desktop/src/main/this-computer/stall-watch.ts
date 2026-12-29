// Notices a Docker start or update that has stopped moving, such as a Docker that hung while
// unpacking. It only says so: nothing is cancelled, and the words go once anything moves again.
import type { DesktopLocalStackState } from "@lares/contracts";

/**
 * A large layer unpacking onto a slow disk can report nothing but the time passing for several
 * minutes, so this waits as long as the supervisor gives a silent image pull (ten minutes).
 */
export const STACK_STALL_MS = 10 * 60_000;

const WORKING = new Set(["pulling", "starting", "waiting-healthy"]);
/** Compose counts the seconds on a step that is not moving; the count is not progress. */
const ELAPSED = /\b\d+(\.\d+)?\s?(ms|s)\b/g;

const quiet = (state: DesktopLocalStackState): DesktopLocalStackState =>
  state.stallHint ? { ...state, stallHint: null } : state;

export class StallWatch {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly seen = new Set<string>();
  private latest: DesktopLocalStackState | undefined;

  constructor(
    private readonly hint: () => string,
    private readonly publish: (state: DesktopLocalStackState) => void,
  ) {}

  /** Returns `next` as it should be shown: with the hint dropped once it moved. */
  observe(previous: DesktopLocalStackState, next: DesktopLocalStackState): DesktopLocalStackState {
    this.latest = next;
    if (!WORKING.has(next.phase)) {
      this.stop();
      return quiet(next);
    }
    let moved = previous.phase !== next.phase || previous.layerBytes !== next.layerBytes;
    const line = next.output === previous.output ? undefined : next.output.at(-1);
    if (line !== undefined) {
      const told = line.replace(ELAPSED, "");
      moved ||= !this.seen.has(told);
      this.seen.add(told);
    }
    if (!moved && this.timer !== undefined) return this.latest;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.latest) {
        this.latest = { ...this.latest, stallHint: this.hint() };
        this.publish(this.latest);
      }
    }, STACK_STALL_MS);
    this.timer.unref?.();
    this.latest = quiet(next);
    return this.latest;
  }

  private stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.seen.clear();
  }
}
