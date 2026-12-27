// What the Windows uninstaller runs before it deletes Lares: takes back what Always on changed
// outside the app's folders. Never run for an update. No window opens.
import { bestEffort } from "@lares/logging";
import { app } from "electron";
import { createLidSetting } from "./system/always-on/lid-setting.js";
import { createStartAtSignIn } from "./system/always-on/start-at-sign-in.js";
import { runWindowsTool } from "./system/always-on/windows-tools.js";

async function remove() {
  const signIn = createStartAtSignIn({
    platform: process.platform,
    app,
    windowsStore: false,
    execPath: process.execPath,
    configDir: "",
  });
  if (signIn?.own) await bestEffort("remove the sign-in entry", signIn.set(false));
  if (process.platform === "win32")
    await bestEffort("restore the lid setting", createLidSetting(runWindowsTool).restore());
}

// Not awaited: Electron is not ready until this module has finished loading.
void app.whenReady().then(() => remove().finally(() => app.exit(0)));
