import { deferred } from "@lares/core/test-async";
import { describe, expect, it, vi } from "vitest";
import { createHeldTalk } from "./held-talk";

function box() {
  const ready = deferred<string>();
  const actions = {
    ready: () => ready.promise,
    listen: vi.fn(),
    send: vi.fn(),
    tapped: vi.fn(),
  };
  return { talk: createHeldTalk(actions), actions, ready };
}
const held = async () => true;

describe("the box as its shortcut opens it", () => {
  it.each([
    [true, "send"],
    [false, "tapped"],
  ] as const)("listens while held, then on release with send %s calls %s", async (send, action) => {
    const { talk, actions, ready } = box();
    const opened = talk.opened(held);
    ready.resolve("voice");
    await opened;
    expect(actions.listen).toHaveBeenCalledWith("voice", true);
    expect(talk.down()).toBe(true);
    talk.released(send);
    expect(actions[action]).toHaveBeenCalledOnce();
    expect(talk.down()).toBe(false);
  });

  it("listens until a pause once the keys are up, however early they came up", async () => {
    for (const before of [true, false]) {
      const { talk, actions, ready } = box();
      const opened = talk.opened(held);
      if (!before) await Promise.resolve();
      talk.released(false);
      ready.resolve("voice");
      await opened;
      expect(actions.listen).toHaveBeenCalledWith("voice", false);
      expect(actions.send).not.toHaveBeenCalled();
    }
  });

  it("listens when nothing says whether the shortcut is held", async () => {
    const { talk, actions, ready } = box();
    ready.resolve("voice");
    await talk.opened();
    expect(actions.listen).toHaveBeenCalledWith("voice", false);
  });

  it("starts nothing after something else took over", async () => {
    const { talk, actions, ready } = box();
    const opened = talk.opened(held);
    talk.stop();
    ready.resolve("voice");
    await opened;
    talk.released(true);
    expect(actions.listen).not.toHaveBeenCalled();
    expect(actions.send).not.toHaveBeenCalled();
  });
});
