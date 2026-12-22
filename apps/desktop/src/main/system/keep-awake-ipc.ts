import { LOCAL_ACTIVITY_PATH, LOCAL_SETTINGS_TOKEN_HEADER } from "@lares/contracts/local-settings";
import { net, powerSaveBlocker } from "electron";
import { desktop } from "../desktop-state.js";
import { handleIpc } from "../ipc/ipc.js";
import { managedStackTarget } from "../this-computer/stack-capability.js";
import { createKeepAwake, readKeepAwake, writeKeepAwake } from "./keep-awake.js";

/** Staying awake only helps when the bots run here, not on a server elsewhere. */
const runsHere = () => desktop.currentSetup?.mode === "new";

export function registerKeepAwake(userDataDir: string) {
  const keepAwake = createKeepAwake({
    blocker: powerSaveBlocker,
    open: async (signal) => {
      const target = runsHere() ? await managedStackTarget() : null;
      if (!target) return null;
      const response = await net.fetch(`${target.origin}${LOCAL_ACTIVITY_PATH}`, {
        headers: { accept: "text/event-stream", [LOCAL_SETTINGS_TOKEN_HEADER]: target.token },
        credentials: "omit",
        redirect: "error",
        bypassCustomProtocolHandlers: true,
        signal,
      });
      return response.ok ? response.body : null;
    },
    sleep: (ms, signal) =>
      new Promise((resolve) => {
        const done = () => {
          clearTimeout(timer);
          signal.removeEventListener("abort", done);
          resolve();
        };
        const timer = setTimeout(done, ms);
        signal.addEventListener("abort", done, { once: true });
      }),
  });
  const state = (enabled: boolean) => (runsHere() ? { enabled } : null);
  void readKeepAwake(userDataDir).then((enabled) => keepAwake.setEnabled(enabled));
  handleIpc("desktop.keepAwake.state", async () => state(await readKeepAwake(userDataDir)));
  handleIpc("desktop.keepAwake.update", async (_event, enabled) => {
    if (typeof enabled !== "boolean") return null;
    await writeKeepAwake(userDataDir, enabled);
    keepAwake.setEnabled(enabled);
    return state(enabled);
  });
}
