import { BotAvatarValueSchema, isBotAvatarFileUrl, parseBotAvatarValue } from "@rakazo/contracts";
import { botLookStyle } from "../bots/bot-look.js";
import { resolvePersonaColorDef } from "./bot-avatar-colors.js";
import { LARES_AVATAR_VIEWBOX, laresAvatarMarkup } from "./lares-avatar-art.js";

/** A static notification portrait, with the same identity, saved photo and character as chat. */
export function notificationAvatarSource(bot: {
  id: string;
  color: string;
  avatarSet?: string | null;
}): string {
  if (isBotAvatarFileUrl(bot.color)) return bot.color;
  const parsed = BotAvatarValueSchema.safeParse(bot.color).success
    ? parseBotAvatarValue(bot.color)
    : null;
  if (parsed?.kind === "image") return parsed.imageUrl;
  const color = resolvePersonaColorDef(
    bot.id,
    parsed && "color" in parsed ? parsed.color : bot.color,
  ).hex;
  const style = botLookStyle(parsed ? bot.color : color, bot.id, bot.avatarSet);
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="${LARES_AVATAR_VIEWBOX}">${laresAvatarMarkup(style, color)}</svg>`)}`;
}
