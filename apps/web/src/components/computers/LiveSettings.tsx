import { Trans } from "@lingui/react/macro";
import { desktopBridge } from "../../lib/platform/desktop";
import { ShortcutSettings } from "./ShortcutSettings";

/** The shortcut that starts Live. Only the desktop app on macOS and Windows has it. */
export function LiveSettings() {
  const live = desktopBridge()?.live;
  return live ? <ShortcutSettings id="live" bridge={live} label={<Trans>Live</Trans>} /> : null;
}
