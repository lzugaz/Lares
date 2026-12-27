import { Trans } from "@lingui/react/macro";
import { desktopBridge } from "../../lib/platform/desktop";
import { ShortcutSettings } from "./ShortcutSettings";

/** Mercury: the box a shortcut opens to do things on this computer. Only the desktop app has it. */
export function AskScreenSettings() {
  const ask = desktopBridge()?.askScreen;
  return ask ? (
    <ShortcutSettings
      id="ask-screen"
      bridge={ask}
      label={<Trans>Mercury</Trans>}
      hint={(state) =>
        state.screenAccess === "needed" ? (
          <Trans>Allow Lares to record your screen in System Settings, then try again.</Trans>
        ) : state.holdToTalk ? (
          <Trans>Hold the shortcut to talk. Let go to send.</Trans>
        ) : null
      }
    />
  ) : null;
}
