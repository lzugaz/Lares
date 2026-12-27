import { bestEffort } from "@lares/logging/best-effort";
import { useLingui } from "@lingui/react/macro";
import * as Notifications from "expo-notifications";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform, Text } from "react-native";
import { currentApiBase, selectedSpaceId } from "../../lib/api/api";
import { loadSessionToken } from "../../lib/api/session";
import { errorText } from "../../lib/api/user-error";
import { native } from "../../lib/native/native";
import type { LiveNotificationSettings } from "../../lib/notifications/live-notifications";
import {
  canPostPromotedNotifications,
  DEFAULT_LIVE_NOTIFICATION_SETTINGS,
  getLiveNotificationSettings,
  openLiveNotificationSettings,
  openPromotedNotificationSettings,
  setLiveNotificationSettings,
} from "../../lib/notifications/live-notifications";
import { registerPushToken } from "../../lib/notifications/push";
import { createQueuedSave } from "../../lib/query/queued-save";
import { SettingsGroup, SettingsRow, SettingsSwitch } from "./settings-group";

/** Android delivers replies itself while connected, so its switches live in the app. */
export function AndroidNotifications() {
  const { t } = useLingui();
  const [settings, setSettings] = useState<LiveNotificationSettings>(
    DEFAULT_LIVE_NOTIFICATION_SETTINGS,
  );
  const [ready, setReady] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const queue = useRef<ReturnType<typeof createQueuedSave<LiveNotificationSettings>> | null>(null);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    void bestEffort(
      "Read notification settings",
      getLiveNotificationSettings().then(setSettings),
    ).finally(() => setReady(true));
  }, []);

  // Allowing notifications in system settings leaves this screen mounted, so re-read on return.
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android") return;
      let active = true;
      const read = () => {
        void bestEffort(
          "Read the notification permission",
          Notifications.getPermissionsAsync().then((permission) => {
            if (active) setBlocked(permission.status === "denied");
          }),
        );
      };
      read();
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") read();
      });
      return () => {
        active = false;
        subscription.remove();
      };
    }, []),
  );

  function update(next: LiveNotificationSettings) {
    queue.current ??= createQueuedSave(settings, {
      onChange: setSettings,
      equals: (a, b) =>
        a.liveConnection === b.liveConnection &&
        a.messages === b.messages &&
        a.needsAttention === b.needsAttention,
      save: async (value) => {
        await setLiveNotificationSettings(
          value,
          currentApiBase(),
          await loadSessionToken(),
          selectedSpaceId() ?? "",
        );
      },
      onSaved: async (value) => {
        if (value.liveConnection && !(await canPostPromotedNotifications())) {
          await openPromotedNotificationSettings();
        }
        await registerPushToken();
      },
      onError: (cause) => setError(errorText(cause, t`Could not update notifications`)),
    });
    setError(null);
    queue.current.update(next);
  }

  return (
    <SettingsGroup accessibilityLabel={t`Notifications`} label={t`Notifications`}>
      {blocked ? (
        <SettingsRow
          detail={t`Android blocked notifications.`}
          onPress={() => void openLiveNotificationSettings()}
          title={t`Notifications`}
        />
      ) : null}
      <SettingsSwitch
        label={t`Live working status`}
        value={settings.liveConnection}
        disabled={!ready}
        onChange={(liveConnection) => update({ ...settings, liveConnection })}
      />
      <SettingsSwitch
        label={t`Agent messages`}
        detail={t`Replies and completed work`}
        value={settings.messages}
        disabled={!ready}
        onChange={(messages) => update({ ...settings, messages })}
      />
      <SettingsSwitch
        label={t`Needs attention`}
        detail={t`Questions, approvals, takeover`}
        value={settings.needsAttention}
        disabled={!ready}
        onChange={(needsAttention) => update({ ...settings, needsAttention })}
      />
      {error ? (
        <Text accessibilityRole="alert" style={{ color: native.secondaryLabel, padding: 16 }}>
          {error}
        </Text>
      ) : null}
    </SettingsGroup>
  );
}
