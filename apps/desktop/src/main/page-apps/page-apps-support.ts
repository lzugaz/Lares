import { app } from "electron";

/** The preload offers `pageApps` only to app windows started with this argument. */
export const PAGE_APPS_ARGUMENT = "--lares-page-apps";

/**
 * Installed page apps start from Lares's own installed files, so only a packaged Lares makes them.
 * The Store package moves to a new folder on every update and Windows hides its AppData, so
 * a page's shortcut and data would not last there.
 */
export function pageAppsSupported() {
  return app.isPackaged && process.windowsStore !== true;
}
