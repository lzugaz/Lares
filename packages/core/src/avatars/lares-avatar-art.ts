import type { LaresAvatarStyle } from "@rakazo/contracts";
import { LARES_AVATAR_STYLES } from "@rakazo/contracts";
import { avatarIdentitySeed } from "./avatar-shape.js";
import { botEyeTone } from "./bot-avatar-colors.js";

/**
 * The Lares characters: soft flat shapes in a darker outline, white pill eyes and a glint.
 * Each one is plain path data in a 128-unit box, so web, mobile and push portraits draw it the
 * same way. A blob takes the bot's color; an object (column, coin, temple...) keeps its own.
 */
export const LARES_AVATAR_VIEWBOX = "0 0 128 128";

const OUTLINE_WIDTH = 3;
const WHITE = "#FFFFFF";

/** What a layer is filled or stroked with: a hex, or a shade of the bot's color. */
type Paint = string | "body" | "deep" | "light";

interface LaresLayerSource {
  d: string;
  fill?: Paint;
  /** Omitted: a darker shade of the fill. `none` leaves the edge bare. */
  stroke?: Paint | "none";
  width?: number;
  opacity?: number;
  cap?: "round";
  dash?: string;
}

interface LaresStyleSource {
  name: string;
  /** The body takes the bot's color. Objects keep their own. */
  tinted: boolean;
  /** Drawn behind the eyes. */
  under: LaresLayerSource[];
  /** Drawn over the eyes: the glint. */
  over?: LaresLayerSource[];
  eyes: { cx: readonly [number, number]; cy: number; width: number; height: number; tilt: number };
  /** Plays the working motion this family of avatars shares (see ui-web styles). */
  motion: number;
}

interface LaresLayer {
  d: string;
  fill: string;
  stroke: string;
  strokeWidth: number;
  opacity: number;
  linecap?: "round";
  dash?: string;
}

interface LaresEye {
  x: number;
  y: number;
  width: number;
  height: number;
  rx: number;
}

interface LaresArt {
  viewBox: string;
  under: LaresLayer[];
  over: LaresLayer[];
  eyes: LaresEye[];
  /** Degrees the face leans, about its own centre. */
  eyeTilt: number;
  eyeOrigin: { x: number; y: number };
  eyeFill: string;
  eyeStroke: string;
  eyeStrokeWidth: number;
}

function channels(hex: string): number[] {
  const full = hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join("")}` : hex;
  return [1, 3, 5].map((i) => Number.parseInt(full.slice(i, i + 2), 16) || 0);
}

function toHex(rgb: readonly number[]): string {
  return `#${rgb
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`.toUpperCase();
}

/** A deeper shade that keeps the hue, for outlines. */
function laresDeepShade(hex: string): string {
  return toHex(channels(hex).map((v) => v * 0.7));
}

function laresLightShade(hex: string): string {
  return toHex(channels(hex).map((v) => v + (255 - v) * 0.4));
}

function paintOf(paint: Paint, body: string): string {
  if (paint === "body") return body;
  if (paint === "deep") return laresDeepShade(body);
  if (paint === "light") return laresLightShade(body);
  return paint;
}

function resolveLayer(layer: LaresLayerSource, body: string): LaresLayer {
  const fill = layer.fill === undefined ? "none" : paintOf(layer.fill, body);
  const stroke =
    layer.stroke === "none"
      ? "none"
      : layer.stroke === undefined
        ? fill === "none"
          ? "none"
          : laresDeepShade(fill)
        : paintOf(layer.stroke, body);
  return {
    d: layer.d,
    fill,
    stroke,
    strokeWidth: stroke === "none" ? 0 : (layer.width ?? OUTLINE_WIDTH),
    opacity: layer.opacity ?? 1,
    ...(layer.cap ? { linecap: layer.cap } : {}),
    ...(layer.dash ? { dash: layer.dash } : {}),
  };
}

const BLOB =
  "M64 22C94 22 114 42 114 70C114 98 96 113 64 113C32 113 14 98 14 70C14 42 34 22 64 22Z";
const LOW_BLOB =
  "M64 34C92 34 112 52 112 78C112 100 94 114 64 114C34 114 16 100 16 78C16 52 36 34 64 34Z";

/** A glint on the shoulder of a body: a short bright stroke. */
const glint = (d: string): LaresLayerSource => ({
  d,
  stroke: WHITE,
  width: 5,
  opacity: 0.55,
  cap: "round",
});

/** A leaf of a laurel sprig, pointing along `angle` degrees from (x, y). */
function leaf(x: number, y: number, angle: number): LaresLayerSource {
  const a = (angle * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const point = (px: number, py: number) =>
    `${Math.round((x + px * c - py * s) * 10) / 10} ${Math.round((y + px * s + py * c) * 10) / 10}`;
  return {
    d: `M${point(0, 0)}C${point(5, -6)} ${point(13, -6)} ${point(17, 0)}C${point(13, 6)} ${point(5, 6)} ${point(0, 0)}Z`,
    fill: "#5E9B3C",
    width: 2,
  };
}

const STYLES: Record<LaresAvatarStyle, LaresStyleSource> = {
  centurion: {
    name: "Centurion",
    tinted: true,
    motion: 5,
    under: [
      {
        d: "M54 44C34 44 20 30 16 10C26 14 32 12 36 4C42 12 50 14 58 10C56 22 58 34 64 44Z",
        fill: "#D82C37",
        width: 2.5,
      },
      { d: "M32 14C36 24 42 32 52 38", stroke: "#8E141E", width: 2, cap: "round" },
      { d: "M44 14C46 24 50 32 56 38", stroke: "#8E141E", width: 2, cap: "round" },
      { d: LOW_BLOB, fill: "body" },
      { d: "M50 38C54 32 66 32 72 38", fill: "#D82C37", width: 2.5 },
    ],
    over: [glint("M30 70C30 62 34 56 40 52")],
    eyes: { cx: [49, 79], cy: 78, width: 12, height: 26, tilt: 8 },
  },
  laurel: {
    name: "Laurel",
    tinted: true,
    motion: 2,
    under: [
      { d: "M18 34C22 40 28 44 34 46", stroke: "#3F7A2A", width: 3, cap: "round" },
      { d: "M110 34C106 40 100 44 94 46", stroke: "#3F7A2A", width: 3, cap: "round" },
      leaf(18, 34, -100),
      leaf(24, 38, -150),
      leaf(24, 24, -60),
      leaf(30, 30, -100),
      leaf(30, 44, -20),
      leaf(110, 34, -80),
      leaf(104, 38, -30),
      leaf(104, 24, -120),
      leaf(98, 30, -80),
      leaf(98, 44, -160),
      { d: BLOB, fill: "body" },
    ],
    over: [glint("M32 62C33 50 40 42 50 38")],
    eyes: { cx: [51, 77], cy: 66, width: 12, height: 26, tilt: 8 },
  },
  column: {
    name: "Column",
    tinted: false,
    motion: 8,
    under: [
      { d: "M34 112H94L98 122H30Z", fill: "#ECE7DB" },
      { d: "M38 36H90L88 112H40Z", fill: "#F5F1E8" },
      {
        d: "M48 40L47 108M60 40L59 108M68 40L69 108M80 40L81 108",
        stroke: "#D6CFC0",
        width: 2,
        cap: "round",
      },
      { d: "M32 18H96V28H32Z", fill: "#ECE7DB" },
      { d: "M30 8H98L96 18H32Z", fill: "#F5F1E8" },
      { d: "M38 28H90V38H38Z", fill: "#F5F1E8" },
      {
        d: "M38 30C26 28 22 40 30 46C36 50 44 44 40 38C38 34 32 36 34 40",
        fill: "none",
        stroke: "#B9B1A0",
        width: 3,
        cap: "round",
      },
      {
        d: "M90 30C102 28 106 40 98 46C92 50 84 44 88 38C90 34 96 36 94 40",
        fill: "none",
        stroke: "#B9B1A0",
        width: 3,
        cap: "round",
      },
    ],
    over: [glint("M46 50V58")],
    eyes: { cx: [53, 75], cy: 76, width: 10, height: 22, tilt: 0 },
  },
  hooded: {
    name: "Hooded",
    tinted: true,
    motion: 1,
    under: [
      {
        d: "M64 10C94 10 114 30 114 62C114 92 96 112 64 112C32 112 14 92 14 62C14 30 34 10 64 10Z",
        fill: "body",
      },
      {
        d: "M114 50C112 76 98 96 74 104L94 112C112 104 122 86 120 60Z",
        fill: "deep",
        stroke: "none",
      },
      { d: "M118 52C114 80 98 100 74 106", stroke: "light", width: 2.5, cap: "round" },
      { d: "M104 78C94 90 82 98 68 102", stroke: "light", width: 2, cap: "round", opacity: 0.7 },
    ],
    over: [glint("M30 54C32 40 40 30 52 26")],
    eyes: { cx: [42, 68], cy: 74, width: 12, height: 26, tilt: 6 },
  },
  scutum: {
    name: "Shield",
    tinted: false,
    motion: 2,
    under: [
      {
        d: "M34 8H94C106 8 112 16 112 28V100C112 112 106 120 94 120H34C22 120 16 112 16 100V28C16 16 22 8 34 8Z",
        fill: "#E8722D",
      },
      {
        d: "M36 16H92C100 16 104 20 104 28V100C104 108 100 112 92 112H36C28 112 24 108 24 100V28C24 20 28 16 36 16Z",
        fill: "none",
        stroke: "#F1C25C",
        width: 3,
      },
      {
        d: "M80 52L100 22M80 52L60 22M80 52L104 70M80 52L100 100",
        fill: "none",
        stroke: "#F3C85F",
        width: 3,
        cap: "round",
      },
      {
        d: "M100 22L92 26M100 22L98 31M60 22L68 26M60 22L62 31M104 70L97 66M104 70L99 76",
        stroke: "#F3C85F",
        width: 3,
        cap: "round",
      },
      { d: "M70 42H90V62H70Z", fill: "#F7E6B8", stroke: "#C99A3B", width: 2.5 },
    ],
    over: [glint("M30 30V44")],
    eyes: { cx: [46, 66], cy: 78, width: 11, height: 24, tilt: 0 },
  },
  blob: {
    name: "Blob",
    tinted: true,
    motion: 5,
    under: [{ d: BLOB, fill: "body" }],
    over: [glint("M32 58C33 48 38 41 46 36")],
    eyes: { cx: [50, 78], cy: 68, width: 12, height: 26, tilt: 8 },
  },
  aureus: {
    name: "Coin",
    tinted: false,
    motion: 3,
    under: [
      { d: "M64 12A52 52 0 1 1 63.9 12Z", fill: "#D8A43C" },
      { d: "M64 17A47 47 0 1 1 63.9 17Z", fill: "#E5B64E", stroke: "#B07C25", width: 2 },
      {
        d: "M64 21A43 43 0 1 1 63.9 21Z",
        fill: "none",
        stroke: "#BE8A2D",
        width: 3,
        dash: "0.1 6.4",
        cap: "round",
      },
    ],
    over: [glint("M30 54C34 42 42 34 52 29")],
    eyes: { cx: [49, 79], cy: 66, width: 12, height: 26, tilt: 8 },
  },
  temple: {
    name: "Temple",
    tinted: false,
    motion: 8,
    under: [
      { d: "M4 118H124V126H4Z", fill: "#F3718D" },
      { d: "M12 108H116V118H12Z", fill: "#F3718D" },
      { d: "M18 56H110V104H18Z", fill: "#EC4C6E" },
      { d: "M20 52H108V60H20Z", fill: "#F3718D" },
      { d: "M24 60H36V106H24ZM92 60H104V106H92Z", fill: "#F3718D" },
      { d: "M6 52L64 10L122 52Z", fill: "#F3718D" },
      { d: "M26 46L64 19L102 46Z", fill: "#F78CA2", stroke: "#CF3F5F", width: 2 },
    ],
    over: [glint("M30 70V86")],
    eyes: { cx: [52, 76], cy: 82, width: 11, height: 22, tilt: 0 },
  },
  legionary: {
    name: "Legionary",
    tinted: true,
    motion: 6,
    under: [
      { d: LOW_BLOB, fill: "body" },
      {
        d: "M14 68C14 38 36 20 64 20C92 20 114 38 114 68L114 72C90 66 38 66 14 72Z",
        fill: "#4F86B6",
      },
      { d: "M12 66C40 58 88 58 116 66L116 76C88 68 40 68 12 76Z", fill: "#E9BB52" },
      { d: "M16 76L30 76L32 104L20 112L14 98Z", fill: "#4F86B6" },
      { d: "M112 76L98 76L96 104L108 112L114 98Z", fill: "#4F86B6" },
      { d: "M56 20C56 14 72 14 72 20Z", fill: "#E9BB52" },
    ],
    over: [glint("M30 54C34 42 42 34 52 30")],
    eyes: { cx: [49, 79], cy: 94, width: 11, height: 22, tilt: 6 },
  },
  amphora: {
    name: "Amphora",
    tinted: false,
    motion: 6,
    under: [
      { d: "M42 34C20 34 18 62 46 64", fill: "none", stroke: "#8E4A29", width: 11, cap: "round" },
      { d: "M42 34C20 34 18 62 46 64", fill: "none", stroke: "#BC6A40", width: 5, cap: "round" },
      { d: "M86 34C108 34 110 62 82 64", fill: "none", stroke: "#8E4A29", width: 11, cap: "round" },
      { d: "M86 34C108 34 110 62 82 64", fill: "none", stroke: "#BC6A40", width: 5, cap: "round" },
      { d: "M50 40C28 52 28 94 46 110C54 118 74 118 82 110C100 94 100 52 78 40Z", fill: "#BC6A40" },
      { d: "M54 42L54 20H74L74 42Z", fill: "#BC6A40" },
      { d: "M46 10H82L84 22H44Z", fill: "#D98558" },
      { d: "M52 112H76V122H52Z", fill: "#A85A33" },
    ],
    over: [glint("M42 62C41 74 44 84 50 92")],
    eyes: { cx: [54, 74], cy: 76, width: 10, height: 20, tilt: 0 },
  },
  aquila: {
    name: "Eagle",
    tinted: false,
    motion: 0,
    under: [
      {
        d: "M50 48C40 34 20 30 4 40L14 46L6 54L18 56L12 66L26 64L24 74L40 66C48 62 52 56 50 48Z",
        fill: "#E8B73F",
      },
      {
        d: "M78 48C88 34 108 30 124 40L114 46L122 54L110 56L116 66L102 64L104 74L88 66C80 62 76 56 78 48Z",
        fill: "#E8B73F",
      },
      { d: "M46 70C46 56 82 56 82 70L86 98L74 120L64 112L54 120L42 98Z", fill: "#EBBE48" },
      { d: "M64 56C52 56 46 46 50 36C54 26 74 26 78 36C82 46 76 56 64 56Z", fill: "#EEC553" },
      { d: "M56 44L64 56L72 44Z", fill: "#F29A38", stroke: "#B8651A", width: 2 },
    ],
    over: [glint("M56 34C58 31 62 30 66 30")],
    eyes: { cx: [57, 71], cy: 38, width: 6, height: 11, tilt: 0 },
  },
  bean: {
    name: "Bean",
    tinted: true,
    motion: 9,
    under: [
      {
        d: "M64 12C90 12 106 32 106 62C106 96 92 114 64 114C36 114 22 96 22 62C22 32 38 12 64 12Z",
        fill: "body",
      },
    ],
    over: [glint("M38 46C40 36 46 28 54 24")],
    eyes: { cx: [51, 77], cy: 62, width: 12, height: 28, tilt: 6 },
  },
};

export const LARES_AVATAR_STYLE_NAMES = Object.fromEntries(
  LARES_AVATAR_STYLES.map((key) => [key, STYLES[key].name]),
) as Record<LaresAvatarStyle, string>;

/** Whether the bot's color paints this character's body (objects keep their own colors). */
export function laresStyleTakesColor(style: LaresAvatarStyle): boolean {
  return STYLES[style].tinted;
}

/** The working motion family of this character, for the shared CSS loops. */
export function laresStyleMotion(style: LaresAvatarStyle): number {
  return STYLES[style].motion;
}

/** The character a bot wears when it has none saved: one per id, spread evenly. */
export function laresStyleForIdentity(identity: string): LaresAvatarStyle {
  return LARES_AVATAR_STYLES[avatarIdentitySeed(identity) % LARES_AVATAR_STYLES.length]!;
}

export function laresAvatarArt(style: LaresAvatarStyle, bodyHex: string): LaresArt {
  const source = STYLES[style];
  const { cx, cy, width, height, tilt } = source.eyes;
  const body = bodyHex;
  // White eyes vanish on a pale body, so a white or near-white blob wears dark ones.
  const paleBody = source.tinted && botEyeTone(body) === "dark";
  return {
    viewBox: LARES_AVATAR_VIEWBOX,
    under: source.under.map((layer) => resolveLayer(layer, body)),
    over: (source.over ?? []).map((layer) => resolveLayer(layer, body)),
    eyes: cx.map((x) => ({ x: x - width / 2, y: cy - height / 2, width, height, rx: width / 2 })),
    eyeTilt: tilt,
    eyeOrigin: { x: (cx[0] + cx[1]) / 2, y: cy },
    eyeFill: paleBody ? "#2B2B33" : WHITE,
    eyeStroke: paleBody ? "#2B2B33" : source.tinted ? laresDeepShade(body) : "#00000070",
    eyeStrokeWidth: 1.8,
  };
}

/** One path that traces the whole character, for group outlines and silhouettes. */
export function laresAvatarSilhouette(style: LaresAvatarStyle): string {
  return STYLES[style].under
    .filter((layer) => layer.fill !== undefined && layer.fill !== "none")
    .map((layer) => layer.d)
    .join("");
}

/** The art as an SVG string, for push portraits and other places that cannot run React. */
export function laresAvatarMarkup(style: LaresAvatarStyle, bodyHex: string): string {
  const art = laresAvatarArt(style, bodyHex);
  const draw = (layer: LaresLayer) =>
    `<path d="${layer.d}" fill="${layer.fill}" stroke="${layer.stroke}" stroke-width="${layer.strokeWidth}" stroke-linejoin="round"${layer.opacity === 1 ? "" : ` opacity="${layer.opacity}"`}${layer.linecap ? ` stroke-linecap="${layer.linecap}"` : ""}${layer.dash ? ` stroke-dasharray="${layer.dash}"` : ""}/>`;
  const eyes = art.eyes
    .map(
      (eye) =>
        `<rect x="${eye.x}" y="${eye.y}" width="${eye.width}" height="${eye.height}" rx="${eye.rx}" fill="${art.eyeFill}" stroke="${art.eyeStroke}" stroke-width="${art.eyeStrokeWidth}"/>`,
    )
    .join("");
  return `${art.under.map(draw).join("")}<g transform="rotate(${art.eyeTilt} ${art.eyeOrigin.x} ${art.eyeOrigin.y})">${eyes}</g>${art.over.map(draw).join("")}`;
}
