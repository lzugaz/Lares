import { bestEffort } from "@lares/logging/best-effort";
import { t } from "@lingui/core/macro";
import { requireOptionalNativeModule } from "expo-modules-core";
import * as Notifications from "expo-notifications";
import { AppRegistry, Platform } from "react-native";
import { NOTIFICATION_ACTION, runNotificationAction } from "./notification-action";
import { deviceNotificationActions } from "./notification-action-device";

/**
 * The buttons iOS shows under a pulled-down notification. Every one needs the phone unlocked:
 * they act as the person, and the session is only readable then. Choices are added per push
 * by the notification extension.
 */
export async function registerNotificationCategories(): Promise<void> {
  if (Platform.OS !== "ios") return;
  const background = { opensAppToForeground: false, isAuthenticationRequired: true };
  const reply = {
    identifier: NOTIFICATION_ACTION.reply,
    buttonTitle: t`Reply`,
    textInput: { submitButtonTitle: t`Send`, placeholder: "" },
    options: background,
  };
  const button = (identifier: string, buttonTitle: string, destructive = false) => ({
    identifier,
    buttonTitle,
    options: { ...background, isDestructive: destructive },
  });
  await Promise.all([
    Notifications.setNotificationCategoryAsync("lares.message", [
      reply,
      button(NOTIFICATION_ACTION.read, t`Mark as read`),
    ]),
    Notifications.setNotificationCategoryAsync("lares.question", [reply]),
    Notifications.setNotificationCategoryAsync("lares.approval", [
      button(NOTIFICATION_ACTION.allow, t`Allow once`),
      button(NOTIFICATION_ACTION.deny, t`Deny`, true),
    ]),
    Notifications.setNotificationCategoryAsync("lares.review", [
      {
        identifier: NOTIFICATION_ACTION.review,
        buttonTitle: t`Review`,
        options: { opensAppToForeground: true },
      },
    ]),
  ]);
}

async function onResponse(response: Notifications.NotificationResponse): Promise<void> {
  const { actionIdentifier, userText, notification } = response;
  // A tap on the notification itself, and Review, open the app: the screens handle those.
  if (
    actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER ||
    actionIdentifier === NOTIFICATION_ACTION.review
  )
    return;
  Notifications.clearLastNotificationResponse();
  try {
    await runNotificationAction(
      { actionId: actionIdentifier, text: userText, data: notification.request.content.data },
      deviceNotificationActions,
    );
  } finally {
    requireOptionalNativeModule<{ finish(): void }>("LaresNotificationActions")?.finish();
  }
}

/** Runs before the first screen: a notification button can start the app with none. */
export function listenForNotificationActions(): void {
  if (Platform.OS === "android") {
    // Started by the native receiver, which hands over what the push said.
    AppRegistry.registerHeadlessTask(
      "LaresNotificationAction",
      () => async (task: { actionId: string; text?: string; data: string }) => {
        await runNotificationAction(
          { actionId: task.actionId, text: task.text, data: JSON.parse(task.data) },
          deviceNotificationActions,
        );
      },
    );
    return;
  }
  if (Platform.OS !== "ios") return;
  const handle = (response: Notifications.NotificationResponse) =>
    void bestEffort("notification action", onResponse(response));
  Notifications.addNotificationResponseReceivedListener(handle);
  const launched = Notifications.getLastNotificationResponse();
  if (launched) handle(launched);
}
