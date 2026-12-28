import { logoAvatarNeedsAttention } from "@lares/core";
import type { MobileBot } from "../api/mobile-types";
import { mobileLogoAvatarActivity } from "../bots/logo-avatar-activity";

/** A bot waiting on you: a question or an approval only you can answer. */
export function botNeedsAttention(bot: Pick<MobileBot, "id" | "status">): boolean {
  return logoAvatarNeedsAttention(mobileLogoAvatarActivity.getActivity(bot.id, bot.status));
}
