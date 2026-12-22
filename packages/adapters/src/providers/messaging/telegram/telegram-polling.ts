import { abortableDelay, anySignal, deadlineSignal } from "@lares/core";
import { getLogger } from "@lares/logging";
import type { TelegramApiCall } from "./telegram-bot-api.js";
import { TelegramApiError } from "./telegram-bot-api.js";

/** "revoked": the token no longer works. "conflict": something else keeps taking the bot's updates. */
export type TelegramPollProblem = "revoked" | "conflict";

/** How long Telegram holds an empty getUpdates open, and the wait for its answer. */
const LONG_POLL_SECONDS = 30;
const LONG_POLL_DEADLINE_MS = (LONG_POLL_SECONDS + 10) * 1000;
const CALL_DEADLINE_MS = 10_000;
const FIRST_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;
/** One 409 is normal while a previous poller's request drains; this many in a row is not. */
const CONFLICTS_TO_REPORT = 3;

/**
 * Receives one bot's messages by long polling `getUpdates`, for a server with no public address
 * that Telegram could call. This is the server waiting on Telegram, not a client polling Lares:
 * each request stays open until a message arrives.
 *
 * An update is confirmed to Telegram only after it was handled and its offset saved, so delivery
 * is at-least-once and the receiver must ignore repeats. Returns when `signal` aborts, `read`
 * answers null, or the token is refused.
 */
export async function pollTelegramBot(options: {
  token: string;
  api: TelegramApiCall;
  /** The offset to ask from, or null once this bot should not be polled with this token. */
  read: () => Promise<{ offset: number | null } | null>;
  /** Handles one update; false when it must be delivered again. */
  deliver: (update: unknown) => Promise<boolean>;
  commit: (offset: number) => Promise<void>;
  report: (problem: TelegramPollProblem | null) => Promise<void>;
  signal: AbortSignal;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}): Promise<void> {
  const { token, api, signal } = options;
  const wait = options.wait ?? abortableDelay;
  let backoff = FIRST_BACKOFF_MS;
  let conflicts = 0;
  let reported: TelegramPollProblem | null | undefined;
  const report = async (problem: TelegramPollProblem | null) => {
    if (problem === reported) return;
    await options.report(problem);
    reported = problem;
  };
  // getUpdates is refused while a webhook is set. Pending messages are kept.
  const deleteWebhook = () =>
    api(
      token,
      "deleteWebhook",
      { drop_pending_updates: false },
      anySignal([signal, deadlineSignal(CALL_DEADLINE_MS)]),
    );
  let webhookCleared = false;

  while (!signal.aborted) {
    try {
      const state = await options.read();
      if (!state) return;
      if (!webhookCleared) {
        await deleteWebhook();
        webhookCleared = true;
      }
      const updates = await api(
        token,
        "getUpdates",
        {
          ...(state.offset === null ? {} : { offset: state.offset }),
          timeout: LONG_POLL_SECONDS,
          allowed_updates: ["message"],
        },
        anySignal([signal, deadlineSignal(LONG_POLL_DEADLINE_MS)]),
      );
      conflicts = 0;
      // The bot may have been disconnected or given a new token while the request was open.
      if (signal.aborted || !(await options.read())) return;
      await report(null);
      for (const update of Array.isArray(updates) ? updates : []) {
        if (signal.aborted) return;
        const id = (update as { update_id?: unknown } | null)?.update_id;
        if (typeof id !== "number") continue;
        if (!(await options.deliver(update))) throw new Error("Inbound processing failed");
        await options.commit(id + 1);
      }
      backoff = FIRST_BACKOFF_MS;
    } catch (error) {
      if (signal.aborted) return;
      const status = error instanceof TelegramApiError ? error.status : undefined;
      if (status === 401 || status === 404) {
        await report("revoked");
        return;
      }
      let delay = (error instanceof TelegramApiError && error.retryAfterMs) || backoff;
      if (status === 409) {
        conflicts += 1;
        webhookCleared = false;
        if (conflicts >= CONFLICTS_TO_REPORT) await report("conflict");
      } else {
        getLogger().warn("Telegram polling failed; retrying", { status });
      }
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
      delay = Math.min(delay, MAX_BACKOFF_MS * 5);
      // An abort ends the wait by rejecting it; the loop condition then ends polling.
      await wait(delay, signal).catch((reason: unknown) => {
        if (!signal.aborted) throw reason;
      });
    }
  }
}
