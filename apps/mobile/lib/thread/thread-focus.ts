import { useFocusEffect, useNavigation } from "expo-router";
import { useCallback, useEffect } from "react";
import { AppState } from "react-native";
import {
  dismissThreadNotifications,
  setOpenNotificationThread,
} from "../notifications/live-notifications";
import { useOpenNotificationThread } from "../notifications/use-open-notification-thread";

/** What the chat does while it is in front: clears its notifications and catches up on read state. */
export function useThreadFocus({
  botId,
  notificationThreadId,
  refreshMentionBots,
  markReadIfVisible,
}: {
  botId?: string;
  notificationThreadId?: string;
  refreshMentionBots: () => Promise<unknown>;
  markReadIfVisible: () => void;
}) {
  const navigation = useNavigation();

  useEffect(() => {
    if (!notificationThreadId || AppState.currentState !== "active" || !navigation.isFocused())
      return;
    void setOpenNotificationThread({ botId, threadId: notificationThreadId }).catch(
      () => undefined,
    );
    void dismissThreadNotifications({ threadId: notificationThreadId }).catch(() => undefined);
  }, [botId, navigation, notificationThreadId]);

  // Covers returning from a pushed screen; the AppState listener covers returning from background.
  useFocusEffect(
    useCallback(() => {
      void refreshMentionBots();
      markReadIfVisible();
    }, [botId, markReadIfVisible, refreshMentionBots]),
  );

  useOpenNotificationThread({
    botId,
    threadId: notificationThreadId,
    navigation,
    markReadIfVisible,
  });
}
