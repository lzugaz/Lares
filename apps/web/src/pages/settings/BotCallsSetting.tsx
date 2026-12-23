import type { AccountChatPreferencesPatch } from "@lares/contracts";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SettingsGroup, SettingsSwitchRow } from "../../components/settings/SettingsRows";
import { useSave, useSpaceQueries } from "../../lib/query/query";

/** Whether bots may ring the person in the app. Calls the person starts need no switch. */
export function BotCallsSetting() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const meRead = queries.me.queryOptions();
  const botCalls = useQuery(meRead).data?.chatPreferences?.botCalls;
  const change = useSave({
    save: async (chatPreferences: AccountChatPreferencesPatch, rpc) => {
      const saved = await rpc.preferences.update({ chatPreferences });
      queryClient.setQueryData(
        meRead.queryKey,
        (current) => current && { ...current, chatPreferences: saved.chatPreferences },
      );
    },
    stale: [meRead.queryKey],
    failed: t`Could not save`,
  });
  // Absent where the server offers no bot calls.
  if (botCalls === undefined) return null;
  return (
    <SettingsGroup>
      <SettingsSwitchRow
        label={<Trans>Bots can call me</Trans>}
        description={<Trans>A bot can ring you in the app.</Trans>}
        data-testid="bot-calls-toggle"
        checked={botCalls}
        disabled={change.pending}
        onCheckedChange={(checked) => change.run({ botCalls: checked })}
      />
    </SettingsGroup>
  );
}
