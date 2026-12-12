import { randomInt } from "node:crypto";
import { BOT_COLORS, LARES_AVATAR_STYLES, parseBotAvatarValue } from "@lares/contracts";
import { botLookStyle, botLookWithStyle, resolvePersonaColorDef } from "@lares/core";

/** A uniform number in [0, 1). */
export type Random = () => number;

const RANDOM_RANGE = 2 ** 32;
const cryptoRandom: Random = () => randomInt(RANDOM_RANGE) / RANDOM_RANGE;

/** One of the options the existing values use least, at random among ties, preferring any not in `avoid`. */
export function pickLeastUsed<T>(
  options: readonly T[],
  used: readonly T[],
  random: Random,
  avoid: readonly T[] = [],
): T {
  const counts = options.map((option) => used.filter((value) => value === option).length);
  const fewest = Math.min(...counts);
  const least = options.filter((_, index) => counts[index] === fewest);
  const preferred = least.filter((option) => !avoid.includes(option));
  const candidates = preferred.length > 0 ? preferred : least;
  return candidates[Math.floor(random() * candidates.length)] ?? options[0]!;
}

/** Cuid-shaped: "c", eight base-36 time digits, then sixteen random base-36 digits. */
function cuidShapedId(random: Random, now: number): string {
  let suffix = "";
  for (let index = 0; index < 16; index++) suffix += Math.floor(random() * 36).toString(36);
  return `c${now.toString(36).padStart(8, "0").slice(-8)}${suffix}`;
}

/**
 * Picks the id and avatar value of a new bot so it looks unlike the user's other bots.
 *
 * The Lares character goes least used first, and a tie between colors goes to one no bot with
 * the same character wears. A value the caller passes is kept: a full value with a character
 * (the create dialog previews one), or a bare color that only gets a character. Bots with a
 * picture do not wear a character and are not counted.
 */
export function chooseBotAvatar(
  existing: readonly { id: string; color: string }[],
  color: string | undefined,
  {
    random = cryptoRandom,
    now = Date.now(),
    id: previewId,
  }: {
    random?: Random;
    now?: number;
    id?: string;
  } = {},
): { id: string; color: string } {
  const id = previewId ?? cuidShapedId(random, now);
  const given = color === undefined ? undefined : parseBotAvatarValue(color);
  if (color !== undefined && (given?.kind === "lares" || given?.kind === "image")) {
    return { id, color };
  }
  const avatars = existing.flatMap((bot) => {
    const avatar = parseBotAvatarValue(bot.color);
    if (avatar.kind === "image") return [];
    return [
      {
        style: botLookStyle(bot.color, bot.id),
        // A color saved as its earlier value is shown as, and so counts as, its palette color.
        color:
          avatar.kind === "color" || avatar.kind === "lares"
            ? resolvePersonaColorDef(bot.id, avatar.color).hex.toUpperCase()
            : undefined,
      },
    ];
  });
  const style = pickLeastUsed(
    LARES_AVATAR_STYLES,
    avatars.map((avatar) => avatar.style),
    random,
  );
  const sameStyle = avatars.flatMap((avatar) =>
    avatar.style === style && avatar.color ? [avatar.color] : [],
  );
  const pickedColor =
    given?.kind === "color"
      ? given.color
      : pickLeastUsed(
          BOT_COLORS,
          avatars.flatMap((avatar) => (avatar.color ? [avatar.color] : [])),
          random,
          sameStyle,
        );
  return { id, color: botLookWithStyle(pickedColor, style) };
}
