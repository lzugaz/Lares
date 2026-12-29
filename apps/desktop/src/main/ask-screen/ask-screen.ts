import path from "node:path";
import type {
  DesktopAskScreenCapture,
  DesktopAskScreenComputer,
  DesktopAskScreenSettings,
  DesktopAskScreenState,
  DesktopHearingReport,
} from "@lares/contracts";
import { DESKTOP_ASK_SCREEN_SETTINGS_PAGES } from "@lares/contracts";
import { isBotChatRouteId, isReservedAppSegment } from "@lares/core";
import { bestEffort, getLogger } from "@lares/logging";
import type { BrowserWindow, Session } from "electron";
import {
  app,
  desktopCapturer,
  dialog,
  globalShortcut,
  screen,
  systemPreferences,
  BrowserWindow as Window,
} from "electron";
import { appWindowTargets, desktop } from "../desktop-state.js";
import { t } from "../i18n.js";
import { handleIpc } from "../ipc/ipc.js";
import type { ActingOverlay } from "../live/acting-overlay.js";
import { remoteServerOrigin } from "../windows/app-window.js";
import {
  parseAskScreenSettings,
  readAskScreenSettings,
  writeAskScreenSettings,
} from "./ask-screen-settings.js";
import { boxBounds } from "./box-bounds.js";
import { keyStateReader } from "./key-state.js";
import type { FrameCapturer } from "./screen-frame.js";
import { captureFrontWindow } from "./screen-frame.js";
import { createTalkKey } from "./talk-key.js";

/** The box's size until its page asks for another; only the height ever changes. */
const BOX = { width: 440, height: 260 };
/** The gap under the box, as under Live's bar. */
const BOTTOM_GAP = 24;
const ASK_PATH = "/app/ask-screen";
const WARM_UP_MS = 20_000;

/** The shortcut and the floating box it opens, for the person who turned it on in Settings. */
function registerAskScreen(
  reopen: (focusComposer: boolean, afterOpen?: (win: BrowserWindow) => void) => void,
  frame: Pick<ActingOverlay, "hold" | "release" | "update">,
  { platform = process.platform } = {},
) {
  const userData = app.getPath("userData");
  let settings: DesktopAskScreenSettings | undefined;
  let registered = false;
  let box: BrowserWindow | null = null;
  /** Taken as the shortcut is pressed, handed to the box once, and kept nowhere else. */
  let pending: DesktopAskScreenCapture | null = null;
  let pressedAt = 0;
  const talkKey = createTalkKey({
    platform,
    isDown: keyStateReader(platform),
    // A page that is not ready misses this and finds the keys up when it asks.
    onRelease: (send) => {
      if (box && !box.isDestroyed()) box.webContents.send("desktop.askScreen.release", send);
    },
  });

  const capturer: FrameCapturer = {
    async screenAccess() {
      if (platform !== "darwin") return "not-required";
      if (systemPreferences.getMediaAccessStatus("screen") !== "granted") {
        // Listing windows is what makes macOS ask the first time.
        await bestEffort(
          "ask for screen recording",
          desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 } }),
        );
      }
      return systemPreferences.getMediaAccessStatus("screen") === "granted" ? "granted" : "needed";
    },
    sources: (types, thumbnailSize) => desktopCapturer.getSources({ types, thumbnailSize }),
    ownNames: () =>
      [desktop.mainWindow, box].flatMap((win) =>
        win && !win.isDestroyed() ? [win.getTitle()] : [],
      ),
  };

  function state(current: DesktopAskScreenSettings): DesktopAskScreenState {
    return {
      ...current,
      registered,
      holdToTalk: talkKey.supported,
      screenAccess:
        platform !== "darwin"
          ? "not-required"
          : systemPreferences.getMediaAccessStatus("screen") === "granted"
            ? "granted"
            : "needed",
    };
  }

  function unregister() {
    talkKey.cancel();
    if (settings && registered) globalShortcut.unregister(settings.accelerator);
    registered = false;
  }

  function apply(next: DesktopAskScreenSettings) {
    unregister();
    settings = next;
    if (next.enabled && !desktop.quitting)
      registered = globalShortcut.register(next.accelerator, () => pressed(next.accelerator));
  }

  function createBox(origin: string, session: Session) {
    const win = new Window({
      ...BOX,
      // A panel takes typing without taking over: the app the person was in stays in front.
      ...(platform === "darwin" ? { type: "panel" } : {}),
      show: false,
      frame: false,
      // The page draws its own rounded shape.
      transparent: true,
      hasShadow: false,
      resizable: false,
      minimizable: false,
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
        // It keeps listening, and measuring itself, when the system calls it covered by the frame.
        backgroundThrottling: false,
      },
    });
    win.setAlwaysOnTop(true, "screen-saver");
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // It sits over the work: no picture a model gets may show it, as with Live's bar.
    win.setContentProtection(true);
    appWindowTargets.set(win, origin);
    // A page that has not asked for a size gets the whole box, whatever the one before it asked.
    win.webContents.on("did-navigate", () => resize(BOX.height));
    win.webContents.on("did-navigate-in-page", (_event, url) => {
      if (new URL(url).pathname !== ASK_PATH) resize(BOX.height);
    });
    win.webContents.on("render-process-gone", () => win.destroy());
    win.on("move", () => frame.update());
    win.on("hide", () => frame.release("box"));
    // The box shows the app's own page and nothing else.
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event, url) => {
      if (new URL(url).origin !== origin) event.preventDefault();
    });
    win.on("closed", () => {
      if (box === win) box = null;
      if (desktop.askScreenWindow === win) desktop.askScreenWindow = null;
      frame.release("box");
    });
    desktop.askScreenWindow = win;
    void win.loadURL(`${origin}${ASK_PATH}`);
    return win;
  }

  /** The box's hold on the frame round the display: up while it is open, under the box. */
  const held = {
    where: () =>
      box && !box.isDestroyed() && box.isVisible()
        ? screen.getDisplayMatching(box.getBounds())
        : null,
    raise: () => {
      if (box && !box.isDestroyed() && box.isVisible()) box.moveTop();
    },
  };

  /** Grows upwards and back, keeping the bottom edge wherever the person dragged it. */
  function resize(height: unknown) {
    if (!box || box.isDestroyed()) return;
    const bounds = box.getBounds();
    const next = boxBounds(bounds, height, screen.getDisplayMatching(bounds).workArea);
    if (next) box.setBounds(next);
  }

  function show(main: BrowserWindow) {
    const origin = desktop.currentTargetUrl ? new URL(desktop.currentTargetUrl).origin : null;
    if (!origin || desktop.quitting) return;
    box ??= createBox(origin, main.webContents.session);
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const { workArea } = display;
    const { height } = box.getBounds();
    box.setBounds({
      x: Math.round(workArea.x + (workArea.width - BOX.width) / 2),
      y: Math.round(workArea.y + workArea.height - height - BOTTOM_GAP),
      width: BOX.width,
      height,
    });
    box.show();
    box.focus();
    box.webContents.send("desktop.askScreen.show");
    warmUp();
    // After the box is on its way, so opening it waits on nothing.
    setImmediate(() => frame.hold("box", held));
  }

  function canUseScreen() {
    const screenAccess = settings && state(settings).screenAccess;
    return computer().allowed && screenAccess !== "needed";
  }

  /** Gets the driver and the list of apps ready while the person types, once this is allowed. */
  function warmUp() {
    if (!canUseScreen()) return;
    void bestEffort(
      "prepare the screen helper",
      Promise.resolve(
        desktop.hostScreen?.apps?.({
          botId: "screen-helper",
          signal: AbortSignal.timeout(WARM_UP_MS),
        }),
      ),
    );
  }

  function pressed(accelerator: string) {
    if (desktop.quitting || desktop.setupWindow || !talkKey.press(accelerator)) return;
    pressedAt = Date.now();
    void open();
  }

  async function open() {
    // The picture is taken first: once the box is up, it is the window in front. With control of
    // the computer the box never uses one, and taking it would only hold the box back.
    pending = canUseScreen() ? null : await captureFrontWindow(capturer);
    const main = desktop.mainWindow;
    if (main && !main.isDestroyed()) show(main);
    else reopen(false, (win) => show(win));
  }

  async function current() {
    settings ??= await readAskScreenSettings(userData);
    return settings;
  }

  handleIpc("desktop.askScreen.state", async () => state(await current()));
  handleIpc("desktop.askScreen.update", async (_event, value) => {
    const next = parseAskScreenSettings(value);
    if (!next) return null;
    const before = await current();
    // Turning it on is the one thing the page cannot do alone: it lets a key press read a window.
    if (next.enabled && !before.enabled && !(await confirmAskScreen())) return state(before);
    await writeAskScreenSettings(userData, next);
    apply(next);
    return state(next);
  });
  handleIpc("desktop.askScreen.take", () => {
    const taken = pending;
    pending = null;
    return taken;
  });
  handleIpc("desktop.askScreen.held", () => talkKey.holding());
  handleIpc("desktop.askScreen.openChat", (_event, target) => {
    const id =
      typeof target === "object" && target !== null
        ? ((target as { botId?: unknown; groupId?: unknown }).botId ??
          (target as { groupId?: unknown }).groupId)
        : undefined;
    const group = typeof target === "object" && target !== null && "groupId" in target;
    if (typeof id !== "string" || !isBotChatRouteId(id)) return;
    if (isReservedAppSegment(id.toLowerCase())) return;
    goTo(group ? `/app/g/${id}` : `/app/${id}`);
  });
  handleIpc("desktop.askScreen.openSettings", (_event, page) => {
    const known = DESKTOP_ASK_SCREEN_SETTINGS_PAGES.find((name) => name === page);
    if (known) goTo(`/app?settings=${known}`);
  });
  handleIpc("desktop.askScreen.computer", () => computer());
  handleIpc("desktop.askScreen.timing", (_event, mark, detail) => {
    if (mark === "listening" && pressedAt) {
      getLogger().info(`mercury: listening ${Date.now() - pressedAt} ms after the shortcut`);
      pressedAt = 0;
    } else if (mark === "first-step" && typeof detail === "number") {
      getLogger().info(`mercury: first step ${detail} ms after the speech ended`);
    } else if (mark === "heard" && typeof detail === "object" && detail !== null) {
      const { audio, microphone, peak, transcription, sinceVoiceMs } =
        detail as DesktopHearingReport;
      getLogger().info(
        `mercury: listened, audio ${String(audio).slice(0, 12)}, microphone ${Boolean(microphone)}, peak ${Number(peak)}, transcription ${String(transcription).slice(0, 12)}, ${Number(sinceVoiceMs)} ms after the voice`,
      );
    }
  });
  handleIpc("desktop.askScreen.resize", (_event, height) => resize(height));
  handleIpc("desktop.askScreen.close", () => {
    pending = null;
    box?.hide();
  });

  /** Shows a page of the app in its own window and puts the box away. */
  function goTo(route: string) {
    const main = desktop.mainWindow;
    if (!main || main.isDestroyed()) return;
    // The app's own router follows history, so the page opens without reloading the window.
    void bestEffort(
      "open a page from the ask box",
      main.webContents.executeJavaScript(
        `history.pushState(null, "", ${JSON.stringify(route)}); dispatchEvent(new PopStateEvent("popstate"))`,
      ),
    );
    if (main.isMinimized()) main.restore();
    main.show();
    main.focus();
    box?.hide();
  }

  return function start() {
    void bestEffort(
      "start ask about my screen",
      (async () => {
        apply(await current());
        app.once("will-quit", () => {
          unregister();
          globalShortcut.unregisterAll();
        });
      })(),
    );
  };
}

/** The computer requests run on. Never the server's own when that is another machine. */
function computer(): DesktopAskScreenComputer {
  const origin = remoteServerOrigin();
  if (!origin) return { deviceId: null, allowed: desktop.hostComputer?.isEnabled() === true };
  const device = desktop.userDevices?.state(origin);
  return {
    deviceId: device?.deviceId ?? "not-paired",
    allowed: device?.allowed === true && Boolean(device.deviceId),
  };
}

async function confirmAskScreen(): Promise<boolean> {
  const win = desktop.mainWindow;
  if (!win || win.isDestroyed()) return false;
  const { response } = await dialog.showMessageBox(win, {
    type: "question",
    message: t("Look at the window in front when you press the shortcut?"),
    buttons: [t("Cancel"), t("Allow")],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  return response === 1;
}

/** The tray's start, which also starts the shortcut. */
export function withAskScreen(
  startTray: () => void,
  reopen: Parameters<typeof registerAskScreen>[0],
  frame: Parameters<typeof registerAskScreen>[1],
): () => void {
  const startAskScreen = registerAskScreen(reopen, frame);
  return () => {
    startTray();
    startAskScreen();
  };
}
