import { Trans } from "@lingui/react/macro";
import { desktopBridge } from "../../lib/platform/desktop";
import { ShortcutSettings } from "./ShortcutSettings";

/** The shortcut that asks a bot about the window in front. Only the desktop app has it. */
export function AskScreenSettings() {
  const ask = desktopBridge()?.askScreen;
  return ask ? (
    <ShortcutSettings
      id="ask-screen"
      bridge={ask}
      label={<Trans>Ask about my screen</Trans>}
      hint={(state) =>
        state.screenAccess === "needed" ? (
          <Trans>Allow Lares to record your screen in System Settings, then try again.</Trans>
        ) : null
      }
    />
  ) : null;
}
