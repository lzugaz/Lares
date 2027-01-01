import type { ChatAlert } from "@lares/contracts";

/**
 * What someone may do from the notification itself, decided by the server from the stored card.
 * `review` only opens the app.
 */
export type PushAction =
  | { type: "message" | "review" }
  | { type: "question" | "approval"; runId: string; messageId: string }
  | {
      type: "choices";
      runId: string;
      messageId: string;
      choices: Array<{ id: string; label: string }>;
    };

export interface NotificationMessage {
  /**
   * Verified sender metadata. `avatar` is a bounded thumbnail at most 96px, base64 encoded;
   * `avatarLarge` is the same drawing at up to 120px for devices that draw the sender larger
   * than Android's 96px limit, when one fits the payload budget.
   */
  sender?: { botId: string; name: string; avatar?: string; avatarLarge?: string };
  kind: ChatAlert["kind"];
  title: string;
  body: string;
  botId: string;
  threadId: string;
  /** The finished run, so a device that also polls for finished work does not alert twice. */
  runId?: string;
  /** Group chat that owns threadId, so a tap does not open the bot's direct thread. */
  groupId?: string;
  /** Unread chats to show on the app icon, when the sender knows them. */
  badge?: number;
  /** Absent means a message can be replied to, and anything waiting on the person opens the app. */
  action?: PushAction;
}

/** A product-authored transactional email, independent of its delivery vendor. */
export interface TransactionalEmail {
  to: string | string[];
  /** Sends as this address, such as a bot's own, instead of the provider's configured one. */
  from?: string;
  cc?: string[];
  /** Where replies go, instead of the provider's configured reply-to address. */
  replyTo?: string;
  subject: string;
  text: string;
  html?: string;
  headers?: Record<string, string>;
}
