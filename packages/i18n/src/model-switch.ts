import type { MessageModel, ModelSwitch } from "@lares/contracts";
import { t } from "@lingui/core/macro";

/** The chat line for a run that moved to another model or account. */
export function modelSwitchLabel(
  { from, to, reason }: ModelSwitch,
  name: (model: MessageModel) => string,
): string {
  const previous = name(from);
  const next = name(to);
  if (from.provider === to.provider && from.modelId === to.modelId) {
    if (reason === "limit") return t`${previous} hit its limit. Now using another account.`;
    if (reason === "sign_in") return t`${previous} couldn't sign in. Now using another account.`;
    return t`${previous} didn't answer. Now using another account.`;
  }
  if (reason === "limit") return t`${previous} hit its limit. Now using ${next}.`;
  if (reason === "sign_in") return t`${previous} couldn't sign in. Now using ${next}.`;
  return t`${previous} didn't answer. Now using ${next}.`;
}
