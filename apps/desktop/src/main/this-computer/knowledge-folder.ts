import { dialog } from "electron";
import { desktop } from "../desktop-state.js";
import type { IpcHandler } from "../ipc/ipc.js";
import { isManagedComputerRequest } from "./computer-access.js";

/**
 * The folder picker for the documents bots may search. Only the app's own local instance asks:
 * its server runs on this computer, so the path means the same folder there. The person's pick
 * in the native dialog is the only way a path reaches the server from this app.
 */
export const chooseKnowledgeFolder: IpcHandler<"desktop.knowledge.chooseFolder"> = async (
  event,
) => {
  if (!isManagedComputerRequest(event)) return null;
  const win =
    desktop.mainWindow !== null && !desktop.mainWindow.isDestroyed() ? desktop.mainWindow : null;
  const options: Electron.OpenDialogOptions = { properties: ["openDirectory"] };
  const result = await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options));
  return result.canceled ? null : (result.filePaths[0] ?? null);
};
