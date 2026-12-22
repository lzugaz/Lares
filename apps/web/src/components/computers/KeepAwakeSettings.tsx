import { toast } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { desktopBridge } from "../../lib/platform/desktop";
import { useQueryUserId, useSave } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { SettingsSwitchRow } from "../settings/SettingsRows";

/** Only the desktop app running Lares on this computer offers it. */
export function KeepAwakeSettings() {
  const { t } = useLingui();
  const keepAwake = desktopBridge()?.keepAwake;
  const userId = useQueryUserId();
  const key = [`user:${userId ?? ""}`, "keepAwake"];
  const state = useQuery({
    queryKey: key,
    queryFn: () => keepAwake?.state() ?? null,
    enabled: Boolean(keepAwake),
  });
  const save = useSave({
    save: async (enabled: boolean) => keepAwake?.update(enabled),
    stale: [key],
    onFailed: (error) => toast.error(errorText(error, t`Could not change`)),
  });
  if (!state.data) return null;
  return (
    <SettingsSwitchRow
      label={<Trans>Keep this computer awake while bots are working</Trans>}
      data-testid="keep-awake-toggle"
      checked={state.data.enabled}
      disabled={save.pending}
      onCheckedChange={(enabled) => save.run(enabled)}
    />
  );
}
