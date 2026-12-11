import { app } from "electron";

/** The preload offers `pageApps` only to app windows started with this argument. */
export const PAGE_APPS_ARGUMENT = "--lares-page-apps";

/** Installed page apps start from Lares's own installed files, so only a packaged Lares makes them. */
export function pageAppsSupported() {
  return app.isPackaged;
}
