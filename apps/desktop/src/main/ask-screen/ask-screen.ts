import path from "node:path";
import type {
  DesktopAskScreenCapture,
  DesktopAskScreenSettings,
  DesktopAskScreenState,
} from "@lares/contracts";
import { isBotChatRouteId, isReservedAppSegment } from "@lares/core";
import { bestEffort } from "@lares/logging";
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
import {
  parseAskScreenSettings,
  readAskScreenSettings,
  writeAskScreenSettings,
} from "./ask-screen-settings.js";
import type { FrameCapturer } from "./screen-frame.js";
import { captureFrontWindow } from "./screen-frame.js";

const BOX = { width: 440, height: 380 };
const ASK_PATH = "/app/ask-screen";

/** The shortcut and the floating box it opens, for the person who turned it on in Settings. */
export function registerAskScreen(
  reopen: (focusComposer: boolean, afterOpen?: (win: BrowserWindow) => void) => void,
  { platform = process.platform } = {},
) {
  const userData = app.getPath("userData");
  let settings: DesktopAskScreenSettings | undefined;
  let registered = false;
  let box: BrowserWindow | null = null;
  /** Taken as the shortcut is pressed, handed to the box once, and kept nowhere else. */
  let pending: DesktopAskScreenCapture | null = null;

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
      screenAccess:
        platform !== "darwin"
          ? "not-required"
          : systemPreferences.getMediaAccessStatus("screen") === "granted"
            ? "granted"
            : "needed",
    };
  }

  function unregister() {
    if (settings && registered) globalShortcut.unregister(settings.accelerator);
    registered = false;
  }

  function apply(next: DesktopAskScreenSettings) {
    unregister();
    settings = next;
    if (next.enabled && !desktop.quitting)
      registered = globalShortcut.register(next.accelerator, open);
  }

  function createBox(origin: string, session: Session) {
    const win = new Window({
      ...BOX,
      show: false,
      frame: false,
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
      },
    });
    win.setAlwaysOnTop(true, "screen-saver");
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    appWindowTargets.set(win, origin);
    // The box shows the app's own page and nothing else.
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event, url) => {
      if (new URL(url).origin !== origin) event.preventDefault();
    });
    win.on("closed", () => {
      if (box === win) box = null;
      if (desktop.askScreenWindow === win) desktop.askScreenWindow = null;
    });
    desktop.askScreenWindow = win;
    void win.loadURL(`${origin}${ASK_PATH}`);
    return win;
  }

  function show(main: BrowserWindow) {
    const origin = desktop.currentTargetUrl ? new URL(desktop.currentTargetUrl).origin : null;
    if (!origin || desktop.quitting) return;
    box ??= createBox(origin, main.webContents.session);
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    box.setPosition(
      Math.round(display.workArea.x + (display.workArea.width - BOX.width) / 2),
      Math.round(display.workArea.y + display.workArea.height * 0.2),
    );
    box.show();
    box.focus();
    box.webContents.send("desktop.askScreen.show");
  }

  async function open() {
    if (desktop.quitting || desktop.setupWindow) return;
    // The picture is taken first: once the box is up, it is the window in front.
    pending = await captureFrontWindow(capturer);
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
  handleIpc("desktop.askScreen.openChat", (_event, target) => {
    const main = desktop.mainWindow;
    const id =
      typeof target === "object" && target !== null
        ? ((target as { botId?: unknown; groupId?: unknown }).botId ??
          (target as { groupId?: unknown }).groupId)
        : undefined;
    const group = typeof target === "object" && target !== null && "groupId" in target;
    if (!main || main.isDestroyed() || typeof id !== "string" || !isBotChatRouteId(id)) return;
    if (isReservedAppSegment(id.toLowerCase())) return;
    const route = group ? `/app/g/${id}` : `/app/${id}`;
    // The app's own router follows history, so the chat opens without reloading the window.
    void bestEffort(
      "open chat from ask box",
      main.webContents.executeJavaScript(
        `history.pushState(null, "", ${JSON.stringify(route)}); dispatchEvent(new PopStateEvent("popstate"))`,
      ),
    );
    if (main.isMinimized()) main.restore();
    main.show();
    main.focus();
    box?.hide();
  });
  handleIpc("desktop.askScreen.close", () => {
    pending = null;
    box?.hide();
  });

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

async function confirmAskScreen(): Promise<boolean> {
  const win = desktop.mainWindow;
  if (!win || win.isDestroyed()) return false;
  const { response } = await dialog.showMessageBox(win, {
    type: "question",
    message: t("Send the window in front to a bot when you press the shortcut?"),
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
): () => void {
  const startAskScreen = registerAskScreen(reopen);
  return () => {
    startTray();
    startAskScreen();
  };
}
