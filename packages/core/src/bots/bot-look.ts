import type { BotAvatarSet, LaresAvatarStyle } from "@rakazo/contracts";
import { BOT_COLORS, LARES_AVATAR_STYLES, parseBotAvatarValue } from "@rakazo/contracts";
import { DEFAULT_BOT_AVATAR_COLOR, resolvePersonaColorDef } from "../avatars/bot-avatar-colors.js";
import { laresStyleForIdentity } from "../avatars/lares-avatar-art.js";
import { newClientId } from "../primitives/client-id.js";

function pick<T>(options: readonly T[]): T {
  return options[Math.floor(Math.random() * options.length)]!;
}

/** The look a bot being created starts with, before anyone picks. */
export interface NewBotLook {
  /** Reserved bot id, so the bot keeps the id its preview was drawn for. */
  id: string;
  /** The stored avatar value: a palette color and a Lares character. */
  color: string;
}

export function newBotLook(): NewBotLook {
  const id = `c${newClientId().replaceAll("-", "").slice(0, 24)}`;
  return { id, color: botLookWithStyle(pick(BOT_COLORS), pick(LARES_AVATAR_STYLES)) };
}

/** What `bots/create` needs so the new bot looks like its preview. */
export function newBotLookInput(look: NewBotLook): { color: string; id: string } {
  return { color: look.color, id: look.id };
}

/** What a look picker shows as chosen for a stored avatar value. */
export interface BotLookState {
  photo: boolean;
  /** The character worn; with a photo, the one the bot would wear without it. */
  style: LaresAvatarStyle;
  /** The palette color; a bot saved with a color's earlier, deeper value still selects it. */
  color: string;
}

/**
 * The character a stored value draws. A value without one takes it from the bot's id, and a
 * bot saved under the removed Lares logo set (`avatarSet: "rakazo"`) wears the centurion.
 * compat-shim(after v0.23.0): the `avatarSet` branch only serves bots saved before the sets went.
 */
export function botLookStyle(
  value: string,
  identity = "",
  avatarSet?: BotAvatarSet | string | null,
): LaresAvatarStyle {
  const parsed = parseBotAvatarValue(value);
  if (parsed.kind === "lares") return parsed.style;
  return avatarSet === "rakazo" && parsed.kind === "color"
    ? "centurion"
    : laresStyleForIdentity(identity);
}

export function botLookState(value: string, identity = ""): BotLookState {
  const parsed = parseBotAvatarValue(value);
  const stored =
    parsed.kind === "color" || parsed.kind === "lares" ? parsed.color : DEFAULT_BOT_AVATAR_COLOR;
  return {
    photo: parsed.kind === "image",
    style: botLookStyle(value, identity),
    color: resolvePersonaColorDef("preview", stored).hex,
  };
}

export function botLookWithStyle(color: string, style: LaresAvatarStyle): string {
  return `${color}::lares_${style}`;
}

/** Keeps the character when the color changes; a photo is replaced by the character. */
export function botLookWithColor(value: string, color: string, identity = ""): string {
  return botLookWithStyle(color, botLookState(value, identity).style);
}
