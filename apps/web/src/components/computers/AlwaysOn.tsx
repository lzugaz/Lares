import type { DesktopAlwaysOnState } from "@lares/contracts";
import { Button, Switch, toast } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Power } from "lucide-react";
import { useEffect, useId } from "react";
import { desktopBridge } from "../../lib/platform/desktop";
import { useQueryUserId, useSave } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { IconTooltip } from "../IconTooltip";
import { SettingsSwitchRow } from "../settings/SettingsRows";

/**
 * The desktop app's "Always on" switch: null unless it runs Lares on this computer. The app says
 * when it changes, so the sidebar, Settings and the tray agree.
 */
function useAlwaysOn() {
  const { t } = useLingui();
  const alwaysOn = desktopBridge()?.alwaysOn;
  const userId = useQueryUserId();
  const queryClient = useQueryClient();
  const key = [`user:${userId ?? ""}`, "alwaysOn"];
  const read = useQuery({
    queryKey: key,
    queryFn: () => alwaysOn?.state() ?? null,
    enabled: Boolean(alwaysOn),
  });
  useEffect(
    () =>
      alwaysOn?.onChange(
        () =>
          void queryClient.invalidateQueries({ queryKey: [`user:${userId ?? ""}`, "alwaysOn"] }),
      ),
    [alwaysOn, queryClient, userId],
  );
  const save = useSave({
    save: async (enabled: boolean) => alwaysOn?.update(enabled),
    stale: [key],
    onFailed: (error) => toast.error(errorText(error, t`Could not change`)),
  });
  return { state: read.data ?? null, pending: save.pending, set: save.run };
}

/** What still stops this computer, and what is wrong right now if anything is. */
function useAlwaysOnCopy(state: DesktopAlwaysOnState | null) {
  const { t } = useLingui();
  if (!state) return { limit: "", warning: null };
  const limit =
    state.lid === "kept"
      ? t`Stays awake with the lid closed while plugged in. Sleep, shutting down or an empty battery still stop it.`
      : state.lid === "none"
        ? t`Sleep or shutting down still stops it.`
        : t`Keep it plugged in with the lid open. Closing the lid, Sleep, shutting down or an empty battery still stop it.`;
  const warning =
    state.problem === "hold"
      ? t`Turned off: this computer refused to stay awake.`
      : state.problem === "signIn"
        ? t`Turned off: Lares is not allowed to start when you sign in.`
        : !state.enabled
          ? null
          : state.lid === "refused"
            ? t`Windows did not allow the lid change. Closing the lid puts it to sleep.`
            : state.lid === "sleeps"
              ? t`Closing the lid puts it to sleep.`
              : state.lid === "kept" && state.onBattery
                ? t`On battery, closing the lid puts it to sleep.`
                : null;
  return { limit, warning };
}

/** One quiet row above the account footer; in the narrow sidebar, one button. */
export function AlwaysOnSidebar({ mini }: { mini: boolean }) {
  const { t } = useLingui();
  const id = useId();
  const { state, pending, set } = useAlwaysOn();
  const { limit, warning } = useAlwaysOnCopy(state);
  if (!state) return null;
  const name = t`Always on`;
  if (mini) {
    return (
      <div className="flex shrink-0 justify-center" data-testid="always-on">
        <IconTooltip side="inline-end" label={`${name}. ${warning ?? limit}`}>
          <Button
            variant={state.enabled ? "default" : "ghost"}
            size="icon"
            aria-label={name}
            aria-pressed={state.enabled}
            aria-describedby={`${id}-description`}
            disabled={pending}
            className={state.enabled ? undefined : "text-muted-foreground"}
            onClick={() => set(!state.enabled)}
          >
            <Power aria-hidden="true" />
          </Button>
        </IconTooltip>
        <span id={`${id}-description`} className="sr-only">
          {warning ?? limit}
        </span>
      </div>
    );
  }
  return (
    <div className="mx-2.5 shrink-0 ps-2.5" data-testid="always-on">
      <div className="flex min-h-9 items-center justify-between gap-2">
        <IconTooltip side="top" label={limit}>
          <label htmlFor={id} id={`${id}-label`} className="truncate text-body text-foreground">
            {name}
          </label>
        </IconTooltip>
        <Switch
          id={id}
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-description`}
          checked={state.enabled}
          disabled={pending}
          onCheckedChange={(enabled) => set(enabled)}
        />
      </div>
      <p
        id={`${id}-description`}
        className={warning ? "pb-1 text-label text-muted-foreground" : "sr-only"}
      >
        {warning ?? limit}
      </p>
    </div>
  );
}

export function AlwaysOnSettings() {
  const { state, pending, set } = useAlwaysOn();
  const { limit, warning } = useAlwaysOnCopy(state);
  if (!state) return null;
  return (
    <SettingsSwitchRow
      label={<Trans>Always on</Trans>}
      description={warning ?? limit}
      data-testid="always-on-toggle"
      checked={state.enabled}
      disabled={pending}
      onCheckedChange={(enabled) => set(enabled)}
    />
  );
}
