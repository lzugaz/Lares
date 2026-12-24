import { randomUUID } from "node:crypto";
import type { RealtimeFanout } from "@lares/adapter-kit";
import { deadlineSignal } from "@lares/core";
import { bestEffort } from "@lares/logging";

/** Someone who walked away approves nothing. */
const ANSWER_WITHIN_MS = 5 * 60_000;

/** The person's own id is in the topic, so only their answer reaches their question. */
const topic = (userId: string, askId: string) => `screen-helper:${userId}:${askId}`;

/** Asks and waits for the person's tap, on whichever API process it arrives. Silence is a no. */
export async function askInHelper(
  realtime: Pick<RealtimeFanout, "subscribe">,
  userId: string,
  show: (askId: string) => void,
  signal: AbortSignal,
): Promise<boolean> {
  const askId = randomUUID();
  const waiting = deadlineSignal(ANSWER_WITHIN_MS, signal);
  let settle: (allowed: boolean) => void = () => undefined;
  const answered = new Promise<boolean>((resolve) => {
    settle = resolve;
  });
  const refuse = () => settle(false);
  waiting.addEventListener("abort", refuse, { once: true });
  // Listening starts before the question shows, so a quick tap is never missed. An empty
  // payload only means the listener reconnected.
  const unsubscribe = await realtime.subscribe(topic(userId, askId), (payload) => {
    if (payload === "allow" || payload === "deny") settle(payload === "allow");
  });
  try {
    if (waiting.aborted) refuse();
    else show(askId);
    const allowed = await answered;
    signal.throwIfAborted();
    return allowed;
  } finally {
    waiting.removeEventListener("abort", refuse);
    await bestEffort("screen_helper.unsubscribe", unsubscribe());
  }
}

export async function answerScreenHelper(
  realtime: Pick<RealtimeFanout, "publish">,
  userId: string,
  input: { askId: string; allow: boolean },
): Promise<void> {
  await realtime.publish(topic(userId, input.askId), input.allow ? "allow" : "deny");
}
