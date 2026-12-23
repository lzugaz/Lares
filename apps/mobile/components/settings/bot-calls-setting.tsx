import type { AccountChatPreferencesPatch } from "@lares/contracts";
import { useLingui } from "@lingui/react/macro";
import { Alert } from "react-native";
import { accountRpcQuery, queryClient, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { ACCOUNT_SETTINGS } from "../../lib/query/settings-target";
import { SettingsGroup, SettingsSwitch } from "./settings-group";

/** Whether bots may ring the person. Calls the person starts need no switch. */
export function BotCallsSetting() {
  const { t } = useLingui();
  const meRead = accountRpcQuery("me");
  const botCalls = useScreenQuery(meRead).data?.chatPreferences?.botCalls;
  const change = useSave({
    target: ACCOUNT_SETTINGS,
    save: async (chatPreferences: AccountChatPreferencesPatch, send) => {
      queryClient.setQueryData(
        meRead.queryKey,
        await send("preferences/update", { chatPreferences }),
      );
    },
    stale: [meRead.queryKey],
    onFailed: () => Alert.alert(t`Could not save`),
  });
  // Absent where the server offers no bot calls.
  if (botCalls === undefined) return null;
  return (
    <SettingsGroup>
      <SettingsSwitch
        label={t`Bots can call me`}
        detail={t`A bot can ring you in the app.`}
        value={botCalls}
        disabled={change.pending}
        onChange={(next) => change.run({ botCalls: next })}
      />
    </SettingsGroup>
  );
}
