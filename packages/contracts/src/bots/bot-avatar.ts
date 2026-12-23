import * as z from "zod";

/** Per-bot set. Missing values belong to the original renderer. */
export const BotAvatarSetSchema = z.enum(["organic", "lares"]);
export type BotAvatarSet = z.infer<typeof BotAvatarSetSchema>;
export const DEFAULT_NEW_BOT_AVATAR_SET: BotAvatarSet = "organic";

export function resolveBotAvatarSet(value?: string | null): BotAvatarSet {
  return value === "lares" ? "lares" : "organic";
}

export interface BotColorDef {
  id: string;
  name: string;
  /** The bot's one color: its avatar, name and bubble all start from it. */
  hex: string;
  /** Deeper value this color was stored as before; existing bots still resolve through it. */
  previousHex?: string;
}

/** The one bot palette: every picker offers it and the server assigns from it. */
export const BOT_COLOR_LIST: readonly BotColorDef[] = [
  { id: "white", name: "Staff White", hex: "#FFFFFF" },
  {
    id: "violet",
    name: "Executive Violet",
    hex: "#A97EFE",
    previousHex: "#8B5CF6",
  },
  {
    id: "green",
    name: "Emerald",
    hex: "#00C972",
    previousHex: "#10B981",
  },
  {
    id: "orange",
    name: "Forge Orange",
    hex: "#FF781C",
    previousHex: "#F97316",
  },
  {
    id: "cyan",
    name: "Cyber Cyan",
    hex: "#1CC3B0",
    previousHex: "#06B6D4",
  },
  {
    id: "blue",
    name: "Cobalt Blue",
    hex: "#2A92FE",
    previousHex: "#3B82F6",
  },
  {
    id: "yellow",
    name: "Amber Gold",
    hex: "#FFAF38",
    previousHex: "#EAB308",
  },
  {
    id: "brown",
    name: "Caramel Bronze",
    hex: "#A27952",
    previousHex: "#8D6E63",
  },
  {
    id: "red",
    name: "Crimson Red",
    hex: "#FF3E51",
    previousHex: "#EF4444",
  },
  {
    id: "magenta",
    name: "Neon Pink",
    hex: "#FF5EB1",
    previousHex: "#EC4899",
  },
  {
    id: "gray",
    name: "Slate Silver",
    hex: "#94A3B8",
    previousHex: "#64748B",
  },
  { id: "wine", name: "Lares Wine", hex: "#A8233D" },
];

/** The color Lares itself wears: the first bot, sign-in and any bot without a color. */
const LARES_BOT_COLOR = BOT_COLOR_LIST.find((color) => color.id === "wine")!.hex;

export const BOT_COLORS: readonly string[] = BOT_COLOR_LIST.map((color) => color.hex);

/**
 * More colors the pickers offer after the palette. Only the palette seeds a bot that has no color
 * yet, so these never change how an existing bot looks.
 */
const BOT_EXTRA_COLORS: readonly string[] = [
  "#E8DCC2", // plaster
  "#6E1F2F", // burgundy
  "#C8693E", // terracotta
  "#D9A441", // ochre
  "#7A8B3A", // olive
  "#2F5D9E", // Roman blue
  "#1F3A5F", // navy
  "#6B2F7A", // Tyrian purple
  "#3A3A44", // charcoal
  "#8BE04E", // lime
  "#5CC8FF", // sky
];

/** Every color the pickers list, in order. */
export const BOT_PICKER_COLORS: readonly string[] = [...BOT_COLORS, ...BOT_EXTRA_COLORS];

/** The Lares characters a bot can wear, in the order the pickers list them. */
export const LARES_AVATAR_STYLES = [
  "centurion",
  "laurel",
  "column",
  "hooded",
  "scutum",
  "blob",
  "aureus",
  "temple",
  "legionary",
  "amphora",
  "aquila",
  "bean",
] as const;
/**
 * The personal assistant's own character. It is not in the list above, so nothing that offers or
 * picks a character can give it to another bot, and the server refuses it from a caller.
 */
const ASSISTANT_AVATAR_STYLE = "lar";
export type LaresAvatarStyle = (typeof LARES_AVATAR_STYLES)[number] | typeof ASSISTANT_AVATAR_STYLE;

function isLaresAvatarStyle(value: string): value is LaresAvatarStyle {
  return [...LARES_AVATAR_STYLES, ASSISTANT_AVATAR_STYLE].some((style) => style === value);
}

/**
 * compat-shim(after v0.23.0): bots saved with an earlier studio shape (`::shape_N`) keep reading
 * as the Lares character that replaced that shape. Index order is the earlier shape list.
 */
const LEGACY_SHAPE_STYLES: readonly LaresAvatarStyle[] = [
  "temple",
  "aquila",
  "scutum",
  "column",
  "aureus",
  "blob",
  "amphora",
  "laurel",
];

/**
 * 256x256 webp data URLs from Avatar Studio stay well under this. Cap writes so
 * a pasted raw photo cannot bloat every bot list payload.
 */
export const BOT_AVATAR_VALUE_MAX_LENGTH = 200_000;

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const STYLE_SUFFIX = new RegExp(
  `^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})::(?:lares_(?:${[...LARES_AVATAR_STYLES, ASSISTANT_AVATAR_STYLE].join("|")})|shape_\\d+)$`,
);
const DATA_IMAGE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

export const BOT_AVATAR_FILE_PATH = "/api/v1/bot-avatars";
const AVATAR_FILE_URL = new RegExp(`^${BOT_AVATAR_FILE_PATH}/[\\w-]+/[\\w-]+/[a-f0-9]{32}$`);

export function botAvatarFileUrl(spaceId: string, botId: string, version: string): string | null {
  const url = `${BOT_AVATAR_FILE_PATH}/${spaceId}/${botId}/${version}`;
  return isBotAvatarFileUrl(url) ? url : null;
}

export function isBotAvatarFileUrl(value: string): boolean {
  return AVATAR_FILE_URL.test(value);
}

type ParsedBotAvatar =
  | { kind: "image"; imageUrl: string }
  | { kind: "lares"; color: string; style: LaresAvatarStyle }
  | { kind: "color"; color: string }
  | { kind: "other"; raw: string };

export function parseBotAvatarValue(value: string | undefined): ParsedBotAvatar {
  const raw = value ?? "";
  if (raw.startsWith("data:image/") || isBotAvatarFileUrl(raw)) {
    return { kind: "image", imageUrl: raw };
  }
  if (raw.includes("::lares_")) {
    const [color, style = ""] = raw.split("::lares_");
    if (isLaresAvatarStyle(style)) return { kind: "lares", color: color || LARES_BOT_COLOR, style };
  }
  if (raw.includes("::shape_")) {
    const [color, rawShape = "0"] = raw.split("::shape_");
    const shape = /^\d+$/.test(rawShape) ? Number(rawShape) : 0;
    const style =
      LEGACY_SHAPE_STYLES[Number.isSafeInteger(shape) ? shape % LEGACY_SHAPE_STYLES.length : 0]!;
    return { kind: "lares", color: color || LARES_BOT_COLOR, style };
  }
  if (HEX_COLOR.test(raw)) return { kind: "color", color: raw };
  return { kind: "other", raw };
}

/** The one look of every personal assistant, stored on its bot. */
export const ASSISTANT_AVATAR = `${LARES_BOT_COLOR}::lares_${ASSISTANT_AVATAR_STYLE}`;

export function isAssistantAvatar(value: string | undefined): boolean {
  const parsed = parseBotAvatarValue(value);
  return parsed.kind === "lares" && parsed.style === ASSISTANT_AVATAR_STYLE;
}

/** True for values we persist on `bots.color` (hex, a hex with a Lares style, or data image). */
export function isBotAvatarValue(raw: string): boolean {
  if (!raw || raw.length > BOT_AVATAR_VALUE_MAX_LENGTH) return false;
  return HEX_COLOR.test(raw) || STYLE_SUFFIX.test(raw) || DATA_IMAGE.test(raw);
}

export const BotAvatarValueSchema = z
  .string()
  .min(1)
  .max(BOT_AVATAR_VALUE_MAX_LENGTH)
  .refine(isBotAvatarValue, { message: "Invalid bot avatar" });
