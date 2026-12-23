import path from "node:path";
import type { HostScreen, HostScreenPoint } from "@lares/adapters/host-screen";
import { HostScreenError } from "@lares/adapters/host-screen";
import type { DesktopLiveSettings, DesktopLiveStart, DesktopLiveState } from "@lares/contracts";
import { BOT_NAME_MAX_LENGTH, Id } from "@lares/contracts";
import { bestEffort } from "@lares/logging";
import type { BrowserWindow, Display, Session } from "electron";
import {
  app,
  dialog,
  globalShortcut,
  powerMonitor,
  screen,
  BrowserWindow as Window,
} from "electron";
import { parseAskScreenSettings } from "../ask-screen/ask-screen-settings.js";
import { appWindowTargets, desktop } from "../desktop-state.js";
import { deviceName } from "../devices/user-device.js";
import { t } from "../i18n.js";
import { handleIpc } from "../ipc/ipc.js";
import { remoteServerOrigin } from "../windows/app-window.js";
import { startLiveCapture } from "./live-capture.js";
import { keyboardIdleSeconds } from "./live-keyboard.js";
import { liveOverlayUrl } from "./live-overlay.js";
import { liveHostScreen } from "./live-screen.js";
import { readLiveSettings, writeLiveSettings } from "./live-settings.js";
import type { Takeover } from "./live-takeover.js";
import { createTakeover } from "./live-takeover.js";

/** A small "Live is on" pill, and the larger bar for when there is something to read or tap. */
const PILL = { width: 280, height: 60 };
const PANEL = { width: 400, height: 260 };
const LIVE_PATH = "/app/live";
const SAMPLE_MS = 100;
const POINT_SHOWN_MS = 4_000;

type Reopen = (focusComposer: boolean, afterOpen?: (win: BrowserWindow) => void) => void;

/** Everything Live keeps while it runs; dropping it stops watching and listening for Esc. */
interface Running {
  takeover: Takeover;
  stopCapture: () => void;
  sampler: NodeJS.Timeout;
  display: Display;
}

/**
 * Live on this computer: the shortcut, the floating bar, the screen it sends while running, the
 * person's way of taking over, and the marks a bot draws. The server decides what the bot may do;
 * this only ever narrows it.
 */
export function createLive(deps: {
  reopen: Reopen;
  /** macOS Accessibility and Screen Recording; true once both are allowed. */
  prepareAccess: () => Promise<boolean>;
  platform?: NodeJS.Platform;
}) {
  const platform = deps.platform ?? process.platform;
  const supported = platform === "darwin" || platform === "win32";
  const userData = app.getPath("userData");
  const keyIdleSeconds = keyboardIdleSeconds(platform, () => powerMonitor.getSystemIdleTime());
  let settings: DesktopLiveSettings | undefined;
  let registered = false;
  let bar: BrowserWindow | null = null;
  let barOrigin: string | null = null;
  let running: Running | null = null;
  let overlay: BrowserWindow | null = null;
  let overlayTimer: NodeJS.Timeout | undefined;

  const sendBar = (channel: "desktop.live.frame" | "desktop.live.control", value: string) => {
    if (bar && !bar.isDestroyed()) bar.webContents.send(channel, value);
  };

  function closeOverlay() {
    clearTimeout(overlayTimer);
    if (overlay && !overlay.isDestroyed()) overlay.destroy();
    overlay = null;
  }

  function stop() {
    if (!running) return;
    running.stopCapture();
    clearInterval(running.sampler);
    globalShortcut.unregister("Escape");
    running = null;
    closeOverlay();
  }

  function listenForEscape(takeover: Takeover) {
    globalShortcut.register("Escape", () => takeover.escape());
  }

  function start() {
    stop();
    const takeover = createTakeover({
      onControl: (control) => {
        sendBar("desktop.live.control", control);
        // Stopping never waits on the page.
        if (control === "stop") stop();
      },
    });
    const next: Running = {
      takeover,
      display: screen.getDisplayNearestPoint(screen.getCursorScreenPoint()),
      stopCapture: () => undefined,
      sampler: setInterval(() => {
        const origin = desktop.currentTargetUrl && new URL(desktop.currentTargetUrl).origin;
        // A server switch ends it: the bar belongs to the server it was opened for.
        if (origin !== barOrigin) return close();
        takeover.sample({
          cursor: screen.getCursorScreenPoint(),
          idleSeconds: powerMonitor.getSystemIdleTime(),
          keyIdleSeconds: keyIdleSeconds?.(),
        });
      }, SAMPLE_MS),
    };
    running = next;
    next.stopCapture = startLiveCapture((frame, display) => {
      next.display = display;
      sendBar("desktop.live.frame", frame);
    });
    listenForEscape(takeover);
  }

  async function point(mark: HostScreenPoint) {
    if (!running) throw new HostScreenError("Live is not on, so nothing can be pointed at.");
    closeOverlay();
    const { bounds } = running.display;
    const win = new Window({
      ...bounds,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      show: false,
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    overlay = win;
    win.setIgnoreMouseEvents(true);
    win.setAlwaysOnTop(true, "screen-saver");
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.setContentProtection(true);
    await win.loadURL(liveOverlayUrl(mark, bounds));
    if (overlay !== win || win.isDestroyed()) return;
    win.showInactive();
    overlayTimer = setTimeout(closeOverlay, POINT_SHOWN_MS);
  }

  function close() {
    stop();
    const win = bar;
    bar = null;
    desktop.liveWindow = null;
    if (win && !win.isDestroyed()) win.destroy();
  }

  function createBar(origin: string, session: Session, botId: string | null) {
    const win = new Window({
      ...PILL,
      show: false,
      // Stop works on the first click while another app is in front.
      acceptFirstMouse: true,
      frame: false,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: app.name,
      webPreferences: {
        preload: path.join(import.meta.dirname, "preload.cjs"),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        session,
        // The bar keeps listening and sending while another app is in front.
        backgroundThrottling: false,
      },
    });
    win.setAlwaysOnTop(true, "screen-saver");
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // The bot sees the person's screen, not Live's own controls.
    win.setContentProtection(true);
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    win.setPosition(
      Math.round(workArea.x + (workArea.width - PILL.width) / 2),
      Math.round(workArea.y + workArea.height - PILL.height - 24),
    );
    appWindowTargets.set(win, origin);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event, url) => {
      if (new URL(url).origin !== origin) event.preventDefault();
    });
    win.on("closed", () => {
      if (bar !== win) return;
      close();
    });
    bar = win;
    barOrigin = origin;
    desktop.liveWindow = win;
    void win.loadURL(`${origin}${LIVE_PATH}${botId ? `?bot=${encodeURIComponent(botId)}` : ""}`);
    // Shown without taking focus, so the person stays in the window they were using.
    win.once("ready-to-show", () => win.showInactive());
  }

  /** Grows upwards and back around the same spot, wherever the person dragged it. */
  function expand(expanded: boolean) {
    if (!bar || bar.isDestroyed()) return;
    const size = expanded ? PANEL : PILL;
    const { x, y, width, height } = bar.getBounds();
    bar.setBounds({
      x: Math.round(x + (width - size.width) / 2),
      y: y + height - size.height,
      ...size,
    });
  }

  function open(botId: string | null = null) {
    if (!supported || desktop.quitting || desktop.setupWindow) return;
    if (bar && !bar.isDestroyed()) {
      bar.showInactive();
      return;
    }
    const show = (main: BrowserWindow) => {
      const origin = desktop.currentTargetUrl && new URL(desktop.currentTargetUrl).origin;
      if (origin && !bar) createBar(origin, main.webContents.session, botId);
    };
    const main = desktop.mainWindow;
    if (main && !main.isDestroyed()) show(main);
    else deps.reopen(false, show);
  }

  /** The shortcut: starts Live, or ends it when it is already on. */
  function toggle() {
    if (!running) return open();
    sendBar("desktop.live.control", "stop");
    stop();
  }

  function unregister() {
    if (settings && registered) globalShortcut.unregister(settings.accelerator);
    registered = false;
  }

  function apply(next: DesktopLiveSettings) {
    unregister();
    settings = next;
    if (next.enabled && !desktop.quitting)
      registered = globalShortcut.register(next.accelerator, toggle);
  }

  async function current() {
    settings ??= await readLiveSettings(userData);
    return settings;
  }

  const state = (value: DesktopLiveSettings): DesktopLiveState => ({ ...value, registered });

  /** The device a remote server drives, turning computer use on first if the person agrees. */
  async function pairedDevice(origin: string): Promise<string | null> {
    if (!desktop.userDevices?.state(origin)?.allowed)
      await desktop.userDevices?.setAllowed(origin, true);
    const device = desktop.userDevices?.state(origin);
    return device?.allowed ? device.deviceId : null;
  }

  async function begin(botName: string): Promise<DesktopLiveStart> {
    const refused = (problem: DesktopLiveStart["problem"]) => ({ problem, deviceId: null });
    if (!supported) return refused("unavailable");
    app.focus({ steal: true });
    const { response } = await dialog.showMessageBox({
      type: "question",
      message: t("Let {bot} use this computer until you stop?", { bot: botName }),
      detail: await deviceName(),
      buttons: [t("Cancel"), t("Allow")],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (response !== 1) return refused("declined");
    if (!(await deps.prepareAccess())) return refused("permissions");
    const origin = remoteServerOrigin();
    const deviceId = origin ? await pairedDevice(origin) : null;
    if (origin && !deviceId) return refused("declined");
    if (!bar || bar.isDestroyed()) return refused("unavailable");
    start();
    return { problem: null, deviceId };
  }

  handleIpc("desktop.live.state", async () => (supported ? state(await current()) : null));
  handleIpc("desktop.live.update", async (_event, value) => {
    const next = parseAskScreenSettings(value);
    if (!next || !supported) return null;
    await writeLiveSettings(userData, next);
    apply(next);
    return state(next);
  });
  handleIpc("desktop.live.open", (_event, botId) => {
    const id = Id.safeParse(botId);
    if (!id.success) return;
    desktop.askScreenWindow?.hide();
    open(id.data);
  });
  handleIpc("desktop.live.begin", async (_event, botName) =>
    typeof botName === "string" && botName.length <= BOT_NAME_MAX_LENGTH ? begin(botName) : null,
  );
  handleIpc("desktop.live.working", (_event, active) => {
    if (typeof active === "boolean") running?.takeover.setWorking(active);
  });
  handleIpc("desktop.live.expand", (_event, expanded) => {
    if (typeof expanded === "boolean") expand(expanded);
  });
  handleIpc("desktop.live.release", () => stop());
  handleIpc("desktop.live.close", () => close());

  return {
    /** The screen driver as bots reach it, with the person's takeover in front of it. */
    screen: (inner: HostScreen) =>
      liveHostScreen(
        inner,
        {
          current: () => running?.takeover ?? null,
          async pressingEscape(action) {
            if (!running) return action();
            globalShortcut.unregister("Escape");
            try {
              return await action();
            } finally {
              if (running) listenForEscape(running.takeover);
            }
          },
        },
        point,
      ),
    /** The tray's start, which also starts the shortcut. */
    withShortcut: (startTray: () => void) => () => {
      startTray();
      void bestEffort(
        "start Live",
        (async () => {
          apply(await current());
          app.once("will-quit", () => {
            unregister();
            stop();
          });
        })(),
      );
    },
  };
}
