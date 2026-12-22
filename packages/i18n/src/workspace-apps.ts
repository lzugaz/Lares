import type { WorkspaceAppId } from "@lares/contracts";
import { t } from "@lingui/core/macro";

/** Shared display label for a workspace lab app across web and mobile. */
export function workspaceAppLabel(id: WorkspaceAppId): string {
  switch (id) {
    case "mail":
      return t`Mail`;
    case "calendar":
      return t`Calendar`;
    case "board":
      return t`Board`;
    case "collections":
      return t`CRM`;
    case "tables":
      return t`Tables`;
  }
}
