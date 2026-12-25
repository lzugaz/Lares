import type { BrowserProvider } from "@lares/adapter-kit";
import { disabledBuiltinToolSet } from "@lares/contracts";
import { sandboxKindCapabilities } from "../../computers/sandbox/sandbox-kind-capabilities.js";

/** Whether this run gets the page tools, and which built-in tools are off for it. */
export function resolvePageBrowser(options: {
  computer: { computerAvailable: boolean; computerKind: string; graphical: boolean };
  browser: BrowserProvider;
  heldForTakeover: boolean;
  bot: { disabledBuiltinTools?: readonly string[] };
}) {
  const { computerAvailable, computerKind, graphical } = options.computer;
  const pageBrowserOnly =
    computerAvailable && sandboxKindCapabilities(computerKind).pageBrowserOnly === true;
  // The person already has that browser in front of them, so there is no screen to take over.
  const turnedOffTools = pageBrowserOnly
    ? [...(options.bot.disabledBuiltinTools ?? []), "request_takeover"]
    : options.bot.disabledBuiltinTools;
  return {
    pageBrowserOnly,
    pageBrowserAllowed:
      (graphical || pageBrowserOnly) &&
      options.browser.describe().capabilities.page &&
      !options.heldForTakeover,
    turnedOffTools,
    disabledBuiltinTools: disabledBuiltinToolSet(turnedOffTools),
  };
}
