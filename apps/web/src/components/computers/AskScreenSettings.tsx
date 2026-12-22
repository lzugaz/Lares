import type { DesktopAskScreenSettings } from "@lares/contracts";
import { Button, toast } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { acceleratorFromKeyEvent, formatAccelerator } from "../../lib/desktop/ask-screen-shortcut";
import { desktopBridge } from "../../lib/platform/desktop";
import { useQueryUserId, useSave } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { useEventListener } from "../../lib/use-event-listener";
import { SettingsRow, SettingsSwitchRow } from "../settings/SettingsRows";

/** The shortcut that asks a bot about the window in front. Only the desktop app has it. */
export function AskScreenSettings() {
  const { t } = useLingui();
  const desktop = desktopBridge();
  const ask = desktop?.askScreen;
  const userId = useQueryUserId();
  const key = [`user:${userId ?? ""}`, "askScreen"];
  const state = useQuery({
    queryKey: key,
    queryFn: () => ask?.state() ?? null,
    enabled: Boolean(ask),
  });
  const [choosing, setChoosing] = useState(false);
  const save = useSave({
    save: async (settings: DesktopAskScreenSettings) => ask?.update(settings),
    stale: [key],
    onFailed: (error) => toast.error(errorText(error, t`Could not change`)),
  });
  useEventListener(choosing ? window : null, "keydown", (event) => {
    event.preventDefault();
    if (event.key === "Escape") return setChoosing(false);
    const accelerator = acceleratorFromKeyEvent(event, desktop?.platform ?? "");
    if (!accelerator || !state.data) return;
    setChoosing(false);
    save.run({ enabled: state.data.enabled, accelerator });
  });
  if (!ask || !state.data) return null;
  const { enabled, accelerator, registered, screenAccess } = state.data;
  return (
    <>
      <SettingsSwitchRow
        label={<Trans>Ask about my screen</Trans>}
        data-testid="ask-screen-toggle"
        checked={enabled}
        disabled={save.pending}
        onCheckedChange={(next) => save.run({ enabled: next, accelerator })}
      />
      {enabled ? (
        <SettingsRow
          label={<Trans>Shortcut</Trans>}
          control={
            <Button
              variant="secondary"
              size="sm"
              disabled={save.pending}
              onClick={() => setChoosing(!choosing)}
            >
              {choosing
                ? t`Press the keys`
                : formatAccelerator(accelerator, desktop?.platform ?? "")}
            </Button>
          }
        >
          {!registered ? (
            <p className="text-body-sm text-muted-foreground">
              <Trans>Another app uses this shortcut. Choose a different one.</Trans>
            </p>
          ) : screenAccess === "needed" ? (
            <p className="text-body-sm text-muted-foreground">
              <Trans>Allow Lares to record your screen in System Settings, then try again.</Trans>
            </p>
          ) : null}
        </SettingsRow>
      ) : null}
    </>
  );
}
