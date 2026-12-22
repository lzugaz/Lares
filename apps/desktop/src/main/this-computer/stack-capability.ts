import { app, net } from "electron";
import { desktop } from "../desktop-state.js";
import { t } from "../i18n.js";
import { saveLocalComputerHost } from "./local-settings.js";
import { readStackToken, stackDir } from "./local-stack.js";

/** The app's own stack and the token only it holds, or null when that stack is not answering. */
export async function managedStackTarget(): Promise<{ origin: string; token: string } | null> {
  const origin = new URL(desktop.localStack.webUrl()).origin;
  const token = await readStackToken(stackDir(app.getPath("userData")));
  if (!token || !(await desktop.localStack.matchesDesiredStack())) return null;
  return { origin, token };
}

export async function saveHostChoice(computerHost: "docker" | "this-mac") {
  const target = await managedStackTarget();
  if (!target) throw new Error(t("Local server is unavailable"));
  await saveLocalComputerHost(target, computerHost, (input, init) =>
    net.fetch(input instanceof URL ? input.href : input, {
      ...init,
      bypassCustomProtocolHandlers: true,
    }),
  );
}
