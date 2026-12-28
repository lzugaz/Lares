import { app, dialog } from "electron";
import { startDesktopLocale, t } from "../i18n.js";
import type { StoreDataProblem } from "./store-data.js";

/** Says why the Store build cannot have its data folder yet, and quits. */
export function explainStoreDataProblem(problem: StoreDataProblem) {
  startDesktopLocale(null, app.getPreferredSystemLanguages()[0] ?? app.getLocale());
  // Starting with an empty data folder would cut the person off from what Docker holds.
  // Not showErrorBox: Windows titles that box "Error", which does not say whose it is.
  dialog.showMessageBoxSync({
    type: "error",
    title: t("Lares can't start yet"),
    message:
      problem === "other-copy-open"
        ? t(
            "Another copy of Lares is open on this computer. Quit it from the icon near the clock, then open Lares again.",
          )
        : t(
            "Lares could not copy your settings from the other copy on this computer. Close it, free up disk space, then open Lares again.",
          ),
  });
  app.exit(1);
}
