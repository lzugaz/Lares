import type { DesktopAskScreenSettings } from "@lares/contracts";
import { Button, toast } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useState } from "react";
import { acceleratorFromKeyEvent, formatAccelerator } from "../../lib/desktop/ask-screen-shortcut";
import { desktopBridge } from "../../lib/platform/desktop";
import { useQueryUserId, useSave } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { useEventListener } from "../../lib/use-event-listener";
import { SettingsRow, SettingsSwitchRow } from "../settings/SettingsRows";

/** A desktop feature a global shortcut starts: the switch, and the keys once it is on. */
export function ShortcutSettings<State extends DesktopAskScreenSettings & { registered: boolean }>({
  id,
  bridge,
  label,
  hint,
}: {
  id: string;
  bridge: {
    state: () => Promise<State | null>;
    update: (settings: DesktopAskScreenSettings) => Promise<State | null>;
  };
  label: ReactNode;
  hint?: (state: State) => ReactNode;
}) {
  const { t } = useLingui();
  const desktop = desktopBridge();
  const userId = useQueryUserId();
  const key = [`user:${userId ?? ""}`, id];
  const state = useQuery({ queryKey: key, queryFn: () => bridge.state() });
  const [choosing, setChoosing] = useState(false);
  const save = useSave({
    save: (settings: DesktopAskScreenSettings) => bridge.update(settings),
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
  if (!state.data) return null;
  const { enabled, accelerator, registered } = state.data;
  const note = registered ? (
    hint?.(state.data)
  ) : (
    <Trans>Another app uses this shortcut. Choose a different one.</Trans>
  );
  return (
    <>
      <SettingsSwitchRow
        label={label}
        data-testid={`${id}-toggle`}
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
          {note ? <p className="text-body-sm text-muted-foreground">{note}</p> : null}
        </SettingsRow>
      ) : null}
    </>
  );
}
