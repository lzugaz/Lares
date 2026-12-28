import type { DesktopLiveControl } from "@lares/contracts";
import { globalShortcut, powerMonitor, screen } from "electron";
import { desktop } from "../desktop-state.js";
import { handleIpc } from "../ipc/ipc.js";
import type { Takeover } from "./live-takeover.js";
import { createTakeover } from "./live-takeover.js";

const SAMPLE_MS = 100;

/**
 * The person's say over work the Mercury box started: Esc stops it from whichever app is in
 * front, and using the mouse or keyboard holds it until they rest again.
 */
export function createBoxWatch(
  keyIdleSeconds: (() => number) | undefined,
  /** Whether work the box started is running, for what shows it. */
  onWorking: (active: boolean) => void,
) {
  let watching: { takeover: Takeover; sampler: NodeJS.Timeout } | null = null;

  const send = (control: DesktopLiveControl) => {
    const box = desktop.askScreenWindow;
    if (box && !box.isDestroyed()) box.webContents.send("desktop.askScreen.control", control);
  };
  const listenForEscape = (takeover: Takeover) =>
    globalShortcut.register("Escape", () => {
      // Nothing of the batch in hand runs after this, whatever the page does.
      takeover.escape();
      stop();
      send("stop");
    });

  function stop() {
    if (!watching) return;
    onWorking(false);
    clearInterval(watching.sampler);
    globalShortcut.unregister("Escape");
    watching = null;
  }

  function start() {
    stop();
    const takeover = createTakeover({ onceActed: true, onControl: send });
    watching = {
      takeover,
      sampler: setInterval(
        () =>
          takeover.sample({
            cursor: screen.getCursorScreenPoint(),
            idleSeconds: powerMonitor.getSystemIdleTime(),
            keyIdleSeconds: keyIdleSeconds?.(),
          }),
        SAMPLE_MS,
      ),
    };
    takeover.setWorking(true);
    onWorking(true);
    listenForEscape(takeover);
  }

  handleIpc("desktop.askScreen.working", (_event, active) => {
    // Live has its own watch, and the one Esc.
    if (active === true && !desktop.liveWindow) start();
    else stop();
  });

  return {
    current: () => watching?.takeover ?? null,
    async pressingEscape<T>(action: () => Promise<T>): Promise<T> {
      if (!watching) return action();
      globalShortcut.unregister("Escape");
      try {
        return await action();
      } finally {
        if (watching) listenForEscape(watching.takeover);
      }
    },
  };
}
