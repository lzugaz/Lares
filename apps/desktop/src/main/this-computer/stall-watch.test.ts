import type { DesktopLocalStackState } from "@lares/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalStackEvent } from "./stack-state.js";
import { initialStackState, reduceStackState } from "./stack-state.js";
import { STACK_STALL_MS, StallWatch } from "./stall-watch.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function watched() {
  let state: DesktopLocalStackState = initialStackState("v1.0.0");
  const watch = new StallWatch(
    () => "stuck",
    (next) => {
      state = next;
    },
  );
  const push = (event: LocalStackEvent) => {
    state = watch.observe(state, reduceStackState(state, event));
  };
  push({ type: "check-start" });
  push({ type: "pull-start" });
  return { push, hint: () => state.stallHint ?? null };
}

describe("StallWatch", () => {
  it("speaks up when only the clock moves, and takes it back once something else does", () => {
    const stack = watched();
    stack.push({ type: "output", line: " 1a2b Extracting 1s" });
    for (let seconds = 2; seconds <= 4; seconds += 1) {
      vi.advanceTimersByTime(STACK_STALL_MS / 4);
      stack.push({ type: "output", line: ` 1a2b Extracting ${seconds}s` });
    }
    expect(stack.hint()).toBeNull();
    vi.advanceTimersByTime(STACK_STALL_MS / 4);
    expect(stack.hint()).toBe("stuck");
    stack.push({ type: "output", line: " 1a2b Extracting 900s" });
    expect(stack.hint()).toBe("stuck");
    stack.push({ type: "output", line: " 1a2b Pull complete" });
    expect(stack.hint()).toBeNull();
  });

  it("stays quiet while bytes arrive and once the start has ended", () => {
    const stack = watched();
    for (let step = 1; step <= 5; step += 1) {
      vi.advanceTimersByTime(STACK_STALL_MS - 1);
      stack.push({ type: "output", line: ` 1a2b Downloading ${step}MB` });
    }
    expect(stack.hint()).toBeNull();
    stack.push({ type: "failed", message: "no" });
    vi.advanceTimersByTime(STACK_STALL_MS * 2);
    expect(stack.hint()).toBeNull();
  });
});
