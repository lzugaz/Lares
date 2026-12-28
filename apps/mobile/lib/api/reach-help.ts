import { isPrivateNetworkHost } from "@lares/contracts";
import { t } from "@lingui/core/macro";

/** What to look at when this phone cannot reach the server at `url`. */
export function reachHelp(url: string): string {
  let local = false;
  try {
    local = isPrivateNetworkHost(new URL(url).hostname);
  } catch {
    // Not an address yet: give the general help.
  }
  return local
    ? t`Check that your computer is awake with Lares open, this phone is on the same Wi-Fi, Lares may use the local network in your phone’s settings, and no firewall blocks it.`
    : t`Check that your computer is awake with Lares running and that this phone is online.`;
}
