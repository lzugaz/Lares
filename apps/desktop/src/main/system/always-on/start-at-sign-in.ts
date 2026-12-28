import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { App } from "electron";

/** What a start at sign-in carries, so it opens no window. */
export const BACKGROUND_ARG = "--background";
/** Our own entry's name, so an entry the person made themselves is never touched. */
const WINDOWS_ENTRY = "LaresAlwaysOn";
const LINUX_ENTRY = "lares-always-on.desktop";

/** `blocked`: there is an entry, but the system or the person has turned it off. */
export type SignInStatus = "on" | "off" | "blocked";

export interface StartAtSignIn {
  /** True where the entry is one only this switch makes, so it is always safe to remove. */
  own: boolean;
  read(): Promise<SignInStatus>;
  set(on: boolean): Promise<void>;
}

/**
 * The one place that knows how Lares starts at sign-in. Null where it cannot: a Microsoft Store
 * package needs a startup task declared in its manifest instead.
 */
export function createStartAtSignIn(deps: {
  platform: NodeJS.Platform;
  app: Pick<App, "getLoginItemSettings" | "setLoginItemSettings">;
  windowsStore: boolean;
  execPath: string;
  /** Where Linux reads autostart entries from. */
  configDir: string;
}): StartAtSignIn | null {
  const { platform, app, execPath } = deps;
  if (deps.windowsStore) return null;
  if (platform === "win32") {
    const entry = { path: execPath, args: [BACKGROUND_ARG] };
    return {
      own: true,
      async read() {
        const found = app
          .getLoginItemSettings(entry)
          .launchItems.find((item) => item.name === WINDOWS_ENTRY);
        if (!found) return "off";
        return found.enabled ? "on" : "blocked";
      },
      async set(on) {
        app.setLoginItemSettings({
          ...entry,
          name: WINDOWS_ENTRY,
          openAtLogin: on,
          enabled: on,
        });
      },
    };
  }
  if (platform === "darwin") {
    return {
      // macOS keeps one entry for the app, which the person may have added in System Settings.
      own: false,
      async read() {
        const settings = app.getLoginItemSettings();
        if (settings.status === "requires-approval") return "blocked";
        return settings.openAtLogin ? "on" : "off";
      },
      async set(on) {
        app.setLoginItemSettings({ openAtLogin: on });
      },
    };
  }
  const file = path.join(deps.configDir, "autostart", LINUX_ENTRY);
  return {
    own: true,
    async read() {
      const text = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (text === null) return "off";
      return /^(Hidden=true|X-GNOME-Autostart-enabled=false)$/m.test(text) ? "blocked" : "on";
    },
    async set(on) {
      if (!on) return rm(file, { force: true });
      await mkdir(path.dirname(file), { recursive: true });
      const quoted = execPath.replace(/["`$\\]/g, "\\$&");
      await writeFile(
        file,
        `[Desktop Entry]\nType=Application\nName=Lares\nExec="${quoted}" ${BACKGROUND_ARG}\n`,
      );
    },
  };
}
