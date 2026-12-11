import type { BotAvatarSet, LaresAvatarStyle } from "@rakazo/contracts";
import { parseBotAvatarValue } from "@rakazo/contracts";
import { botLookStyle, resolvePersonaColorDef } from "@rakazo/core";

export type MobileBotAvatarPresentation =
  | { kind: "image"; imageUrl: string }
  | { kind: "lares"; color: string; style: LaresAvatarStyle };

/** Resolve a stored `bots.color` value for native rendering: a photo, or a Lares character. */
export function mobileBotAvatarPresentation(
  value: string,
  identity = "",
  avatarSet?: BotAvatarSet | string | null,
): MobileBotAvatarPresentation {
  const parsed = parseBotAvatarValue(value);
  if (parsed.kind === "image") return parsed;
  const stored = parsed.kind === "color" || parsed.kind === "lares" ? parsed.color : undefined;
  return {
    kind: "lares",
    // A color saved as its earlier, deeper value draws as the color's current one.
    color: resolvePersonaColorDef(identity || "preview", stored).hex,
    style: botLookStyle(value, identity, avatarSet),
  };
}
