const { contextBridge, ipcRenderer } = require("electron");

// A sandboxed preload can only require electron, so channels are named here as literals.
// ipc-channels.ts lists who may call each one; ipc-channels.test.ts fails when the two disagree.

/** Listen for a main-process signal without handing the IPC event to the renderer. */
function subscribe(channel) {
  return (listener) => {
    const handler = () => listener();
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.off(channel, handler);
  };
}

// A tray click can reach the preload before the Shell mounts its Settings listener.
const settingsListeners = new Set();
let pendingSettings = false;
ipcRenderer.on("desktop.settings.open", () => {
  pendingSettings = settingsListeners.size === 0;
  for (const listener of settingsListeners) listener();
});

contextBridge.exposeInMainWorld("laresDesktop", {
  platform: process.platform,
  nativeWindowFrame: process.platform === "win32",
  clipboard: {
    writeText: (text) => ipcRenderer.invoke("desktop.clipboard.write", text),
  },
  appIcon: {
    get: () => ipcRenderer.invoke("desktop.appIcon.get"),
    set: (icon) => ipcRenderer.invoke("desktop.appIcon.set", icon),
  },
  badge: {
    set: (count) => ipcRenderer.invoke("desktop.badge.set", count),
  },
  ...(process.platform === "darwin" && {
    tray: {
      setRecentBots: (bots) => ipcRenderer.invoke("desktop.tray.setRecentBots", bots),
      onOpenBot: (listener) => {
        const handler = (_event, botId) => listener(botId);
        ipcRenderer.on("desktop.tray.openBot", handler);
        return () => ipcRenderer.off("desktop.tray.openBot", handler);
      },
    },
  }),
  askScreen: {
    state: () => ipcRenderer.invoke("desktop.askScreen.state"),
    update: (settings) => ipcRenderer.invoke("desktop.askScreen.update", settings),
    take: () => ipcRenderer.invoke("desktop.askScreen.take"),
    onShow: subscribe("desktop.askScreen.show"),
    held: () => ipcRenderer.invoke("desktop.askScreen.held"),
    onRelease: (listener) => {
      const handler = (_event, send) => listener(send);
      ipcRenderer.on("desktop.askScreen.release", handler);
      return () => ipcRenderer.off("desktop.askScreen.release", handler);
    },
    openChat: (target) => ipcRenderer.invoke("desktop.askScreen.openChat", target),
    computer: () => ipcRenderer.invoke("desktop.askScreen.computer"),
    openSettings: (page) => ipcRenderer.invoke("desktop.askScreen.openSettings", page),
    working: (active) => ipcRenderer.invoke("desktop.askScreen.working", active),
    resize: (height) => ipcRenderer.invoke("desktop.askScreen.resize", height),
    onControl: subscribe("desktop.askScreen.control"),
    timing: (mark, elapsedMs) => ipcRenderer.invoke("desktop.askScreen.timing", mark, elapsedMs),
    close: () => ipcRenderer.invoke("desktop.askScreen.close"),
  },
  // Working the screen is a macOS and Windows feature.
  ...(process.platform !== "linux" && {
    live: {
      state: () => ipcRenderer.invoke("desktop.live.state"),
      update: (settings) => ipcRenderer.invoke("desktop.live.update", settings),
      open: (botId) => ipcRenderer.invoke("desktop.live.open", botId),
      begin: (botName) => ipcRenderer.invoke("desktop.live.begin", botName),
      working: (active) => ipcRenderer.invoke("desktop.live.working", active),
      expand: (expanded) => ipcRenderer.invoke("desktop.live.expand", expanded),
      release: () => ipcRenderer.invoke("desktop.live.release"),
      close: () => ipcRenderer.invoke("desktop.live.close"),
      onFrame: (listener) => {
        const handler = (_event, frame) => listener(frame);
        ipcRenderer.on("desktop.live.frame", handler);
        return () => ipcRenderer.off("desktop.live.frame", handler);
      },
      onControl: (listener) => {
        const handler = (_event, control) => listener(control);
        ipcRenderer.on("desktop.live.control", handler);
        return () => ipcRenderer.off("desktop.live.control", handler);
      },
    },
  }),
  alwaysOn: {
    state: () => ipcRenderer.invoke("desktop.alwaysOn.state"),
    update: (enabled) => ipcRenderer.invoke("desktop.alwaysOn.update", enabled),
    onChange: subscribe("desktop.alwaysOn.changed"),
  },
  keepAwake: {
    state: () => ipcRenderer.invoke("desktop.keepAwake.state"),
    update: (enabled) => ipcRenderer.invoke("desktop.keepAwake.update", enabled),
  },
  bots: {
    quitAndStopAvailable: () => ipcRenderer.invoke("desktop.bots.quitAndStopAvailable"),
    quitAndStop: () => ipcRenderer.invoke("desktop.bots.quitAndStop"),
  },
  computer: {
    managesHostChoice: true,
    requestAccess: () => ipcRenderer.invoke("desktop.computer.requestAccess"),
    revokeAccess: () => ipcRenderer.invoke("desktop.computer.revokeAccess"),
    onConfigure: subscribe("desktop.computer.configure"),
  },
  knowledge: {
    chooseFolder: () => ipcRenderer.invoke("desktop.knowledge.chooseFolder"),
  },
  server: {
    change: () => ipcRenderer.invoke("desktop.server.change"),
    saved: () => ipcRenderer.invoke("desktop.server.saved"),
    switch: (serverUrl) => ipcRenderer.invoke("desktop.server.switch", serverUrl),
  },
  settings: {
    onOpen: (listener) => {
      settingsListeners.add(listener);
      if (pendingSettings) {
        pendingSettings = false;
        listener();
      }
      return () => {
        settingsListeners.delete(listener);
      };
    },
  },
  device: {
    state: () => ipcRenderer.invoke("desktop.device.state"),
    setAllowed: (allowed) => ipcRenderer.invoke("desktop.device.setAllowed", allowed),
    setBrowserEgress: (botId, hosts) =>
      ipcRenderer.invoke("desktop.device.setBrowserEgress", botId, hosts),
  },
  locale: {
    set: (locale) => ipcRenderer.invoke("desktop.locale.set", locale),
  },
  menu: {
    onCommand: (listener) => {
      // The IpcRendererEvent stays in the preload: the renderer only sees the command.
      const handler = (_event, command) => listener(command);
      ipcRenderer.on("desktop.menu.command", handler);
      return () => ipcRenderer.off("desktop.menu.command", handler);
    },
  },
  monitoring: {
    enabled: () => ipcRenderer.invoke("desktop.monitoring.enabled"),
  },
  passkeys: {
    rpIds: () => ipcRenderer.invoke("desktop.passkeys.rpIds"),
  },
  phoneAccess: {
    state: () => ipcRenderer.invoke("desktop.phoneAccess.state"),
    update: (config) => ipcRenderer.invoke("desktop.phoneAccess.update", config),
    relayPairingLink: (code) => ipcRenderer.invoke("desktop.phoneAccess.relayPairingLink", code),
    revoke: (sessionId) => ipcRenderer.invoke("desktop.phoneAccess.revoke", sessionId),
  },
  // Only macOS ships a system recognizer helper; elsewhere dictation keeps its provider path.
  ...(process.platform === "darwin"
    ? {
        speech: {
          start: (language, session) =>
            ipcRenderer.invoke("desktop.speech.start", language, session),
          stop: (session) => ipcRenderer.invoke("desktop.speech.stop", session),
          abort: (session) => ipcRenderer.invoke("desktop.speech.abort", session),
          onEvent: (listener) => {
            // The IpcRendererEvent stays in the preload: the renderer only sees the payload.
            const handler = (_event, payload) => listener(payload);
            ipcRenderer.on("desktop.speech.event", handler);
            return () => ipcRenderer.off("desktop.speech.event", handler);
          },
        },
      }
    : {}),
  // Main starts the window with this argument where it can install pages as apps.
  ...(process.argv.includes("--lares-page-apps")
    ? {
        pageApps: {
          install: (input) => ipcRenderer.invoke("desktop.pageApps.install", input),
          installed: () => ipcRenderer.invoke("desktop.pageApps.installed"),
          open: (appId) => ipcRenderer.invoke("desktop.pageApps.open", appId),
          uninstall: (appId) => ipcRenderer.invoke("desktop.pageApps.uninstall", appId),
        },
      }
    : {}),
  window: {
    close: () => ipcRenderer.invoke("desktop.window.close"),
    minimize: () => ipcRenderer.invoke("desktop.window.minimize"),
    toggleMaximize: () => ipcRenderer.invoke("desktop.window.toggleMaximize"),
    state: () => ipcRenderer.invoke("desktop.window.state"),
  },
  update: {
    state: () => ipcRenderer.invoke("desktop.update.state"),
    check: () => ipcRenderer.invoke("desktop.update.check"),
    download: () => ipcRenderer.invoke("desktop.update.download"),
    install: () => ipcRenderer.invoke("desktop.update.install"),
  },
  whatsNew: {
    pending: () => ipcRenderer.invoke("desktop.whatsNew.pending"),
    seen: () => ipcRenderer.invoke("desktop.whatsNew.seen"),
  },
  oauth: {
    open: (url) => ipcRenderer.invoke("desktop.oauth.open", url),
    cancel: (url) => ipcRenderer.invoke("desktop.oauth.cancel", url),
    onCallback: (listener) => {
      // The IpcRendererEvent stays in the preload: the renderer only sees the code.
      const handler = (_event, callback) => listener(callback);
      ipcRenderer.on("desktop.oauth.callback", handler);
      return () => ipcRenderer.off("desktop.oauth.callback", handler);
    },
  },
  mcpBrowser: {
    clear: (serverId) => ipcRenderer.invoke("desktop.mcpBrowser.clear", serverId),
    onOAuthCallback: (listener) => {
      // The IpcRendererEvent stays in the preload: the renderer only sees the code.
      const handler = (_event, callback) => listener(callback);
      ipcRenderer.on("desktop.mcpBrowser.callback", handler);
      return () => ipcRenderer.off("desktop.mcpBrowser.callback", handler);
    },
  },
});

// A mouse's side buttons step through history, as in a browser. Windows and Linux report them to
// the main process as app commands; macOS only hands them to the page.
if (process.platform === "darwin") {
  window.addEventListener("mouseup", (event) => {
    if (event.button === 3) history.back();
    if (event.button === 4) history.forward();
  });
}
