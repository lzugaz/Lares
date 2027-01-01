import { describe, expect, it, vi } from "vitest";
import type { NotificationActionDeps } from "./notification-action";
import { runNotificationAction } from "./notification-action";

let delivery = 0;
const push = (category: string, extra: Record<string, unknown> = {}) => ({
  category,
  botId: "bot-1",
  threadId: "thread-1",
  spaceId: "space-1",
  deliveryId: `delivery-${++delivery}`,
  card: { runId: "run-1", messageId: "message-1" },
  ...extra,
});

function deps(overrides: Partial<NotificationActionDeps> = {}) {
  return {
    ready: vi.fn(async () => true),
    answer: vi.fn(async () => undefined),
    send: vi.fn(async () => "sent" as const),
    markRead: vi.fn(async () => undefined),
    tell: vi.fn(async () => undefined),
    ...overrides,
  };
}

const fails = (status?: number) =>
  vi.fn(async () => {
    throw Object.assign(new TypeError("Network request failed"), status ? { status } : {});
  });

describe("runNotificationAction", () => {
  it("allows once on the card the push named, in its Space", async () => {
    const device = deps();
    await runNotificationAction({ actionId: "lares.allow", data: push("lares.approval") }, device);
    expect(device.answer).toHaveBeenCalledExactlyOnceWith(
      { botId: "bot-1" },
      { runId: "run-1", messageId: "message-1", answer: "allow", expectedThreadId: "thread-1" },
      "space-1",
    );
    expect(device.tell).not.toHaveBeenCalled();
  });

  it("answers once for a double tap", async () => {
    const device = deps();
    const data = push("lares.approval");
    await Promise.all([
      runNotificationAction({ actionId: "lares.allow", data }, device),
      runNotificationAction({ actionId: "lares.allow", data }, device),
    ]);
    await runNotificationAction({ actionId: "lares.deny", data }, device);
    expect(device.answer).toHaveBeenCalledTimes(1);
  });

  it("only says so when the card was already answered", async () => {
    const device = deps({ answer: fails(409) });
    await runNotificationAction({ actionId: "lares.allow", data: push("lares.approval") }, device);
    expect(device.tell).toHaveBeenCalledWith("gone", expect.anything(), undefined);
    expect(device.send).not.toHaveBeenCalled();
    expect(device.markRead).not.toHaveBeenCalled();
  });

  it("never queues an approval the computer did not get", async () => {
    const device = deps({ answer: fails() });
    await runNotificationAction({ actionId: "lares.allow", data: push("lares.approval") }, device);
    expect(device.send).not.toHaveBeenCalled();
    expect(device.tell).toHaveBeenCalledWith("notSent", expect.anything(), undefined);
  });

  it("does not approve from a push that offered something else", async () => {
    const device = deps();
    for (const category of ["lares.message", "lares.review", "lares.question"])
      await runNotificationAction({ actionId: "lares.allow", data: push(category) }, device);
    await runNotificationAction(
      { actionId: "lares.allow", data: push("lares.approval", { card: undefined }) },
      device,
    );
    expect(device.answer).not.toHaveBeenCalled();
  });

  it("answers with the id of the choice tapped", async () => {
    const device = deps();
    const choices = [
      { id: "red", label: "Red" },
      { id: "blue", label: "Blue" },
    ];
    await runNotificationAction(
      { actionId: "lares.choice.1", data: push("lares.question", { choices }) },
      device,
    );
    expect(device.answer).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ answer: "blue" }),
      "space-1",
    );
  });

  it("sends a reply once under the notification's nonce and marks the chat read", async () => {
    const device = deps();
    const data = push("lares.message", { groupId: "group-1" });
    await runNotificationAction({ actionId: "lares.reply", text: " Hello ", data }, device);
    expect(device.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        target: { groupId: "group-1" },
        text: "Hello",
        clientNonce: `push-reply:${data.deliveryId}`,
      }),
    );
    expect(device.markRead).toHaveBeenCalled();
  });

  it("keeps a typed answer as a reply to its card when the computer is unreachable", async () => {
    const device = deps({ answer: fails(), send: vi.fn(async () => "queued" as const) });
    await runNotificationAction(
      { actionId: "lares.reply", text: "Tuesday", data: push("lares.question") },
      device,
    );
    expect(device.send).toHaveBeenCalledWith(
      expect.objectContaining({ text: "Tuesday", replyToMessageId: "message-1" }),
    );
    expect(device.tell).toHaveBeenCalledWith("queued", expect.anything(), undefined);
  });

  it("repeats back a typed answer to a card that is gone", async () => {
    const device = deps({ answer: fails(409) });
    await runNotificationAction(
      { actionId: "lares.reply", text: "Tuesday", data: push("lares.question") },
      device,
    );
    expect(device.send).not.toHaveBeenCalled();
    expect(device.tell).toHaveBeenCalledWith("gone", expect.anything(), "Tuesday");
  });

  it("says it could not confirm when the call never answers", async () => {
    const device = deps({ answer: vi.fn(() => new Promise<never>(() => {})) });
    await runNotificationAction(
      { actionId: "lares.deny", data: push("lares.approval") },
      device,
      5,
    );
    expect(device.tell).toHaveBeenCalledWith("unconfirmed", expect.anything(), undefined);
  });
});
