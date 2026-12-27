import { deferred } from "@lares/core/test-async";
import { describe, expect, it, vi } from "vitest";
import { createHeldTalk } from "./held-talk";

function box() {
  const ready = deferred<string>();
  const actions = {
    ready: () => ready.promise,
    listen: vi.fn(),
    send: vi.fn(),
    drop: vi.fn(),
  };
  return { talk: createHeldTalk(actions), actions, ready };
}
const held = async () => true;

describe("the box while its shortcut is held", () => {
  it.each([
    [true, "send"],
    [false, "drop"],
  ] as const)("listens, then on release with send %s calls %s", async (send, action) => {
    const { talk, actions, ready } = box();
    const opened = talk.opened(held);
    ready.resolve("voice");
    await opened;
    expect(actions.listen).toHaveBeenCalledWith("voice");
    expect(talk.down()).toBe(true);
    talk.released(send);
    expect(actions[action]).toHaveBeenCalledOnce();
    expect(talk.down()).toBe(false);
  });

  it("does not start listening once the keys are up, however early they came up", async () => {
    const { talk, actions, ready } = box();
    const beforeAnswer = talk.opened(held);
    talk.released(true);
    await beforeAnswer;
    const beforeReady = talk.opened(held);
    await Promise.resolve();
    talk.released(false);
    ready.resolve("voice");
    await beforeReady;
    expect(actions.listen).not.toHaveBeenCalled();
    expect(actions.send).not.toHaveBeenCalled();
  });

  it("does nothing for a box opened without a held shortcut", async () => {
    const { talk, actions } = box();
    await talk.opened(async () => false);
    talk.released(true);
    expect(actions.listen).not.toHaveBeenCalled();
    expect(actions.send).not.toHaveBeenCalled();
    expect(actions.drop).not.toHaveBeenCalled();
  });

  it("ignores the release after something else took over", async () => {
    const { talk, actions, ready } = box();
    ready.resolve("voice");
    await talk.opened(held);
    talk.stop();
    talk.released(true);
    expect(actions.send).not.toHaveBeenCalled();
  });
});
