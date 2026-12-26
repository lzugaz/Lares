import { WORKSPACE_APPS } from "@lares/contracts";
import { matchPath } from "react-router-dom";

/** The workspace app a path belongs to, or undefined on a chat or any other page. */
export function workspaceAppAt(pathname: string) {
  return WORKSPACE_APPS.find((app) => matchPath({ path: app.webPath, end: false }, pathname));
}
