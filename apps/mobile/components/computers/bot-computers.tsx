import type { ComputerStatus } from "@lares/contracts";
import {
  canStopComputer,
  compareComputerStates,
  computerListTargets,
  computerSummary,
} from "@lares/i18n/computer-list";
import { computerLabel } from "@lares/i18n/computer-usage";
import { useLingui } from "@lingui/react/macro";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Alert } from "react-native";
import { errorText } from "../../lib/api/user-error";
import { queryClient, rpcQuery, useSave } from "../../lib/query/query";
import { ACCOUNT_SETTINGS } from "../../lib/query/settings-target";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";

const statusRead = (botId: string) => rpcQuery("computer/status", { botId });

/** The computers this Space's bots work on; a row opens one or stops it. */
export function BotComputers() {
  const { t } = useLingui();
  const router = useRouter();
  const bots = useQuery(rpcQuery("bots/list"), queryClient);
  const targets = computerListTargets(bots.data ?? []);
  const statuses = useQueries(
    {
      queries: targets.map((target) => ({
        ...statusRead(target.botId),
        refetchOnMount: "always" as const,
      })),
    },
    queryClient,
  );
  const stop = useSave({
    target: ACCOUNT_SETTINGS,
    stale: targets.map((target) => statusRead(target.botId).queryKey),
    save: (botId: string, send) => send("computer/stop", { botId }),
  });
  // A computer no bot has started yet does not exist to be listed.
  const rows = targets
    .map((target, index) => ({ target, status: statuses[index]?.data as ComputerStatus }))
    .filter((row) => row.status?.computerId)
    .sort((a, b) => compareComputerStates(a.status, b.status));
  const now = Date.now();
  return (
    <SettingsGroup
      label={t`Bot computers`}
      footer={stop.error ? errorText(stop.error, t`Could not stop`) : undefined}
    >
      {rows.map(({ target, status }) => {
        const [name = ""] = target.botNames;
        const label = computerLabel(target.mode, name);
        const summary = computerSummary(status, now);
        const open = () =>
          router.push({ pathname: "/computer", params: { botId: target.botId, name } });
        return (
          <SettingsRow
            key={status.computerId}
            title={label}
            detail={target.mode === "team" ? `${summary}\n${target.botNames.join(", ")}` : summary}
            chevron="right"
            disabled={stop.pending}
            onPress={() => {
              if (!canStopComputer(status)) return open();
              Alert.alert(label, undefined, [
                { text: t`Open`, onPress: open },
                { text: t`Stop`, style: "destructive", onPress: () => stop.run(target.botId) },
                { text: t`Cancel`, style: "cancel" },
              ]);
            }}
          />
        );
      })}
    </SettingsGroup>
  );
}
