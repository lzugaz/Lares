import type { RealtimeFanout } from "@lares/adapter-kit";
import type { ChatAlert } from "@lares/contracts";
import { ChatAlertSchema } from "@lares/contracts";

/** Transient: an alert published while the user has no app open is not replayed. */
export interface ChatAlerts {
  publish(userId: string, alert: ChatAlert): Promise<void>;
  /**
   * Alerts for `spaceId`, plus those from any Space where a bot needs the person, so routine
   * completions elsewhere never crowd the queue.
   */
  follow(userId: string, spaceId: string, signal?: AbortSignal): AsyncGenerator<ChatAlert>;
}

/** A stream that stops reading keeps only the newest alerts. */
const MAX_QUEUED_ALERTS = 20;

export function chatAlertTopic(userId: string): string {
  return `chat-alerts:${userId}`;
}

/**
 * Without a realtime fanout nothing is published and the stream stays open and empty. A failed
 * subscribe ends the stream with that error, so the app reconnects.
 */
export function createChatAlerts(realtime?: RealtimeFanout): ChatAlerts {
  return {
    async publish(userId, alert) {
      await realtime?.publish(chatAlertTopic(userId), JSON.stringify(alert));
    },
    async *follow(userId, spaceId, signal) {
      const queue: ChatAlert[] = [];
      let wake: (() => void) | undefined;
      const unsubscribe = realtime
        ? await realtime.subscribe(chatAlertTopic(userId), (payload) => {
            let parsed: unknown;
            try {
              parsed = JSON.parse(payload);
            } catch {
              return;
            }
            const alert = ChatAlertSchema.safeParse(parsed);
            if (!alert.success) return;
            const { kind, reminder } = alert.data;
            const needsPerson = reminder || kind === "help" || kind === "takeover";
            if (alert.data.spaceId !== spaceId && !needsPerson) return;
            if (queue.push(alert.data) > MAX_QUEUED_ALERTS) queue.shift();
            wake?.();
          })
        : async () => {};
      try {
        while (!signal?.aborted) {
          const next = queue.shift();
          if (next) {
            yield next;
            continue;
          }
          await new Promise<void>((resolve) => {
            const done = () => {
              wake = undefined;
              signal?.removeEventListener("abort", done);
              resolve();
            };
            wake = done;
            signal?.addEventListener("abort", done, { once: true });
            if (signal?.aborted) done();
          });
        }
      } finally {
        wake = undefined;
        await unsubscribe();
      }
    },
  };
}
