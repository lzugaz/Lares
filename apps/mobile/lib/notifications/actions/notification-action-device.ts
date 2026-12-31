import { resolveComposerSendPlan } from "@lares/core";
import { bestEffort } from "@lares/logging/best-effort";
import { t } from "@lingui/core/macro";
import * as Notifications from "expo-notifications";
import { captureApiRequestContext, rpc } from "../../api/api";
import { ensureApiBaseLoaded } from "../../api/api-server";
import { installClientUpdates } from "../../api/client-update";
import { loadSessionToken } from "../../api/session";
import { bootstrapI18n } from "../../i18n/i18n";
import { queueSend, sendWaitingMessages } from "../../thread/send/thread-feedback";
import { prepareUnsentSends } from "../../thread/send/unsent-sends";
import type { ActionNotice, NotificationActionDeps } from "./notification-action";

async function inSpace(spaceId: string | undefined) {
  return { requestContext: await captureApiRequestContext(spaceId) };
}

function noticeText(notice: ActionNotice): string {
  if (notice === "gone") return t`This was already answered.`;
  if (notice === "queued") return t`Not sent yet. It will be sent when you open Lares.`;
  if (notice === "unconfirmed") return t`Could not confirm it was sent. Open the chat to check.`;
  return t`Not sent. Open the chat to try again.`;
}

/** The app's own calls, usable when a notification started the app without its screens. */
export const deviceNotificationActions: NotificationActionDeps = {
  async ready() {
    installClientUpdates();
    await ensureApiBaseLoaded();
    await bestEffort("load the language", bootstrapI18n());
    return Boolean(await loadSessionToken());
  },
  async answer(target, card, spaceId) {
    await rpc("threads/answer", { ...target, ...card }, await inSpace(spaceId));
  },
  async send({ target, text, clientNonce, spaceId, threadId, replyToMessageId }) {
    await prepareUnsentSends();
    const botTarget = "botId" in target ? target.botId : undefined;
    const groupTarget = "groupId" in target ? target.groupId : undefined;
    const attempt = queueSend(
      {
        originThreadKey: (groupTarget ?? botTarget)!,
        displayText: text,
        replyPreview: null,
        initialBotTarget: botTarget,
        botTarget,
        groupTarget,
        reroutedToGroup: false,
        plan: resolveComposerSendPlan({ text, mentions: [], hasAttachments: false }),
        attachments: [],
        replyTargetId: replyToMessageId,
        expectedThreadId: botTarget ? threadId : undefined,
      },
      clientNonce,
      spaceId,
    );
    await sendWaitingMessages(true);
    if (attempt.acceptedSeq !== undefined) return "sent";
    return attempt.state === "queued" ? "queued" : "failed";
  },
  async markRead(target, spaceId) {
    await rpc("threads/markRead", target, await inSpace(spaceId));
  },
  async tell(notice, data, keptText) {
    await bestEffort("load the language", bootstrapI18n());
    const { botId, groupId, threadId, spaceId } = data;
    const status = noticeText(notice);
    await Notifications.scheduleNotificationAsync({
      content: {
        title: "Lares",
        body: keptText ? `${status}\n${keptText}` : status,
        data: { botId, groupId, threadId, spaceId },
      },
      trigger: null,
    });
  },
};
