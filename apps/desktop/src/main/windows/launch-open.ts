import type { DesktopReachability } from "@lares/contracts";
import { bestEffort } from "@lares/logging";
import { app } from "electron";
import { desktop } from "../desktop-state.js";
import { t } from "../i18n.js";
import type { StartupTarget } from "../setup/setup-config.js";
import { managedLocalOpenUrl } from "../setup/setup-config.js";
import { showSetupWindow } from "../setup/setup-window.js";
import type { AlwaysOn } from "../system/always-on/always-on.js";
import { BACKGROUND_ARG } from "../system/always-on/start-at-sign-in.js";

interface LaunchDeps {
  probeServer: (
    url: string,
    signal?: AbortSignal,
    headers?: Record<string, string>,
  ) => Promise<DesktopReachability>;
  openServer: (url: string) => Promise<void>;
}

/** A start at sign-in opens no window until one is asked for. */
let deferred: (() => Promise<void>) | undefined;

/** The launch's opening, if it is still waiting to happen; it is handed out once. */
export function takeDeferredOpen() {
  const open = deferred;
  deferred = undefined;
  return open;
}

/** What a launch shows: the app, or setup when there is no server to open. */
async function openStartupTarget(target: StartupTarget, deps: LaunchDeps) {
  if (target.kind === "setup") {
    showSetupWindow();
  } else if (target.source === "saved" && desktop.currentSetup?.mode === "new") {
    const managedUrl = managedLocalOpenUrl(target.url, desktop.localStack.webUrl());
    const managedStackReady =
      managedUrl !== null ? await desktop.localStack.matchesDesiredStack() : false;
    if (managedStackReady && managedUrl !== null) {
      await deps.openServer(managedUrl);
    } else {
      // Missing, stale, foreign, or owned by another process: reconcile the
      // app-managed stack before any API or computer traffic is allowed.
      void desktop.localStack.start();
      showSetupWindow();
    }
  } else if (target.source !== "env") {
    const reachability = await deps.probeServer(
      target.url,
      undefined,
      desktop.currentSetup?.headers,
    );
    if (reachability.ok) {
      // A stack an earlier session left running is taken back when it answers at the saved address.
      if (target.source === "saved") await desktop.localStack.servesAddress(target.url);
      await deps.openServer(target.url);
    } else {
      showSetupWindow(
        target.source === "saved"
          ? t("Could not reconnect to the saved server. {detail}", {
              detail: reachability.error ?? "",
            })
          : (reachability.error ?? null),
      );
    }
  } else {
    await deps.openServer(target.url);
  }
}

/** The local server and this computer's bridge to it, with no window. */
async function startInBackground() {
  if (!(await desktop.localStack.matchesDesiredStack())) await desktop.localStack.start();
  desktop.hostComputer?.activate(true);
}

/** Started by Always on at sign-in, Lares runs with no window; any other launch shows one. */
export async function openAtLaunch(target: StartupTarget, alwaysOn: AlwaysOn, deps: LaunchDeps) {
  const atSignIn =
    process.platform === "darwin"
      ? app.getLoginItemSettings().wasOpenedAtLogin
      : process.argv.includes(BACKGROUND_ARG);
  const local = target.kind === "app" && desktop.currentSetup?.mode === "new";
  if (atSignIn && local && (await alwaysOn.state())?.enabled) {
    deferred = () => openStartupTarget(target, deps);
    void bestEffort("start Lares at sign-in", startInBackground());
  } else {
    await openStartupTarget(target, deps);
  }
}
