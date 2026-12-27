import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keyStateReader } from "./key-state.js";
import {
  acceleratorKeys,
  createTalkKey,
  TALK_HOLD_MS,
  TALK_MAX_MS,
  TALK_REPEAT_MS,
} from "./talk-key.js";

const SHORTCUT = "CommandOrControl+Shift+Space";
const [CONTROL, SHIFT, SPACE] = [0x11, 0x10, 0x20];

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function keyboard() {
  const held = new Set([CONTROL, SHIFT, SPACE]);
  const asked = new Set<number>();
  const released: boolean[] = [];
  const key = createTalkKey({
    platform: "win32",
    isDown: (code) => {
      asked.add(code);
      return held.has(code);
    },
    onRelease: (send) => released.push(send),
    now: () => Date.now(),
  });
  const wait = (ms: number) => vi.advanceTimersByTime(ms);
  return { key, held, asked, released, wait };
}

describe("holding the Mercury shortcut to talk", () => {
  it("sends nothing for a tap", () => {
    const { key, held, released, wait } = keyboard();
    expect(key.press(SHORTCUT)).toBe(true);
    expect(key.holding()).toBe(true);
    wait(TALK_HOLD_MS / 2);
    held.clear();
    wait(100);
    expect(released).toEqual([false]);
    expect(key.holding()).toBe(false);
  });

  it("sends when a hold is let go of, and then stops asking", () => {
    const { key, held, asked, released, wait } = keyboard();
    key.press(SHORTCUT);
    wait(TALK_HOLD_MS * 2);
    held.clear();
    wait(100);
    expect(released).toEqual([true]);
    expect([...asked].sort()).toEqual([SHIFT, CONTROL, SPACE].sort());
    expect(vi.getTimerCount()).toBe(0);
  });

  it("waits until every key of the shortcut is up", () => {
    const { key, held, released, wait } = keyboard();
    key.press(SHORTCUT);
    wait(TALK_HOLD_MS);
    held.delete(SPACE);
    wait(100);
    expect(released).toEqual([]);
    held.clear();
    wait(100);
    expect(released).toEqual([true]);
  });

  it("ignores key repeat while held and just after letting go", () => {
    const { key, held, released, wait } = keyboard();
    key.press(SHORTCUT);
    wait(TALK_HOLD_MS);
    expect(key.press(SHORTCUT)).toBe(false);
    held.clear();
    wait(100);
    expect(key.press(SHORTCUT)).toBe(false);
    wait(TALK_REPEAT_MS);
    expect(key.press(SHORTCUT)).toBe(true);
    expect(released).toEqual([true]);
  });

  it("gives up on a stuck key without sending, and does not start over while it repeats", () => {
    const { key, held, released, wait } = keyboard();
    key.press(SHORTCUT);
    wait(TALK_MAX_MS + 100);
    expect(released).toEqual([false]);
    expect(vi.getTimerCount()).toBe(0);
    expect(key.press(SHORTCUT)).toBe(false);
    held.clear();
    expect(key.press(SHORTCUT)).toBe(true);
  });

  it("sends nothing when the shortcut goes away mid-hold", () => {
    const { key, released, wait } = keyboard();
    key.press(SHORTCUT);
    wait(TALK_HOLD_MS);
    key.cancel();
    expect(released).toEqual([false]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["the system cannot say which keys are down", undefined],
    [
      "asking fails",
      () => {
        throw new Error("no");
      },
    ],
    ["the keys already read as up", () => false],
  ])("just opens the box when %s", (_name, isDown) => {
    const onRelease = vi.fn();
    const key = createTalkKey({ platform: "win32", isDown, onRelease });
    expect(key.press(SHORTCUT)).toBe(true);
    expect(key.press(SHORTCUT)).toBe(true);
    expect(key.holding()).toBe(false);
    expect(onRelease).not.toHaveBeenCalled();
  });

  it("names the shortcut's keys as each system counts them", () => {
    expect(acceleratorKeys(SHORTCUT, "win32")).toEqual([[CONTROL], [SHIFT], [SPACE]]);
    expect(acceleratorKeys(SHORTCUT, "darwin")).toEqual([[55, 54], [56, 60], [49]]);
    expect(acceleratorKeys("Alt+F9", "win32")).toEqual([[0x12], [0x78]]);
    expect(acceleratorKeys("Control+K", "darwin")).toEqual([[59, 62], [40]]);
    expect(acceleratorKeys("Command+7", "darwin")).toEqual([[55, 54], [26]]);
    expect(acceleratorKeys("Command+M", "darwin")).toEqual([[55, 54], [46]]);
    expect(acceleratorKeys(SHORTCUT, "linux")).toBeNull();
    expect(acceleratorKeys("Control+F24", "darwin")).toBeNull();
  });

  it("reads keys only on Windows and macOS, and not at all when the call cannot load", () => {
    expect(keyStateReader("linux")).toBeUndefined();
    const missing = () => {
      throw new Error("no such library");
    };
    expect(keyStateReader("win32", missing)).toBeUndefined();
    expect(keyStateReader("darwin", missing)).toBeUndefined();
  });
});

it("asks a Mac about the letter in the shortcut, not a neighbouring one", () => {
  // From Apple's HIToolbox Events.h (kVK_ANSI_*), which is not in alphabetical or keyboard order.
  const codes = { a: 0, h: 4, g: 5, b: 11, y: 16, t: 17, "6": 22, "5": 23, l: 37, k: 40, m: 46 };
  for (const [key, code] of Object.entries(codes))
    expect(acceleratorKeys(key, "darwin"), key).toEqual([[code]]);
});
