import { Button } from "@lares/ui-web";
import { useLingui } from "@lingui/react/macro";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSwitchRow,
} from "../../components/settings/SettingsRows";
import { useSave } from "../../lib/query/query";

/**
 * The account's privacy switch. The server enforces it; this only sends the choice and shows
 * whether the default model would still go online.
 */
export function PrivacyModeSettings({
  privacyMode,
  defaultModelOnline,
  disabled,
  onOpenModels,
  meKey,
}: {
  privacyMode: boolean;
  defaultModelOnline: boolean;
  disabled?: boolean;
  onOpenModels?: () => void;
  /** Query key of the account read, refreshed after saving. */
  meKey: readonly unknown[];
}) {
  const { t } = useLingui();
  const save = useSave({
    save: async (next: boolean, client) => {
      await client.preferences.update({ privacyMode: next });
    },
    stale: [meKey],
    failed: t`Could not save`,
  });
  return (
    <SettingsGroup title={t`Privacy`} data-testid="settings-privacy">
      <SettingsSwitchRow
        label={t`Keep everything on this computer`}
        description={t`Blocks hosted models, web access, online apps, outgoing email and messages, cloud computers and telemetry.`}
        data-testid="privacy-mode-toggle"
        checked={privacyMode}
        disabled={disabled || save.pending}
        onCheckedChange={(next) => save.run(next)}
      />
      {privacyMode && defaultModelOnline ? (
        <SettingsRow
          label={t`Your default model runs online`}
          description={t`Chats will fail until you choose a model that runs on this computer.`}
          control={
            onOpenModels ? (
              <Button variant="outline" size="sm" onClick={onOpenModels}>
                {t`Choose a model`}
              </Button>
            ) : null
          }
        />
      ) : null}
    </SettingsGroup>
  );
}
