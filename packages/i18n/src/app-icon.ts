import type { AppIcon } from "@lares/contracts";
import { t } from "@lingui/core/macro";

export function appIconLabel(icon: AppIcon): string {
  switch (icon) {
    case "default":
      return t`Original`;
  }
}
