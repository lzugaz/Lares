import type { LaresAvatarStyle } from "@lares/contracts";
import { LARES_AVATAR_STYLES } from "@lares/contracts";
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
  /** The face sits on something dark whatever the bot's color, so the eyes stay white. */
  darkFace?: boolean;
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
        d: "M12 44C12 14 38 4 64 4C90 4 116 14 116 44C100 30 84 24 64 24C44 24 28 30 12 44Z",
        fill: "#D82C37",
      },
      {
        d: "M64 30C96 30 116 50 116 78C116 106 96 118 64 118C32 118 12 106 12 78C12 50 32 30 64 30Z",
        fill: "body",
      },
      {
        d: "M14 66C14 38 36 22 64 22C92 22 114 38 114 66C92 58 36 58 14 66Z",
        fill: "#E5A93C",
      },
      { d: "M12 52C40 44 88 44 116 52L116 63C88 55 40 55 12 63Z", fill: "#C98B1E" },
      { d: "M14 62H36L38 98C38 106 28 108 22 102C16 94 14 78 14 62Z", fill: "#E5A93C" },
      { d: "M114 62H92L90 98C90 106 100 108 106 102C112 94 114 78 114 62Z", fill: "#E5A93C" },
      { d: "M64 47L71 55L64 63L57 55Z", fill: "#D82C37" },
    ],
    over: [
      { d: "M28 44C33 36 40 31 48 28", stroke: "#FFFFFF", width: 4, opacity: 0.55, cap: "round" },
    ],
    eyes: { cx: [51, 77], cy: 84, width: 12, height: 26, tilt: 3 },
  },
  laurel: {
    name: "Laurel",
    tinted: true,
    motion: 2,
    under: [
      { d: "M26 34C14 28 12 16 22 14C30 16 32 26 26 34Z", fill: "#1B5E20" },
      { d: "M40 24C30 14 32 6 42 6C48 10 46 18 40 24Z", fill: "#2E7D32" },
      { d: "M64 20C58 10 60 6 64 6C68 6 70 10 64 20Z", fill: "#1B5E20" },
      { d: "M88 24C98 14 96 6 86 6C80 10 82 18 88 24Z", fill: "#2E7D32" },
      { d: "M102 34C114 28 116 16 106 14C98 16 96 26 102 34Z", fill: "#1B5E20" },
      {
        d: "M64 28C95 28 112 48 112 74C112 100 95 114 64 114C33 114 16 100 16 74C16 48 33 28 64 28Z",
        fill: "body",
      },
    ],
    over: [
      { d: "M30 66C28 56 34 46 44 40", stroke: "#FFFFFF", width: 4, opacity: 0.55, cap: "round" },
      { d: "M20 44C40 32 88 32 108 44", stroke: "#1B5E20", width: 4, cap: "round" },
      { d: "M24 46C12 42 10 30 22 28C30 32 30 40 24 46Z", fill: "#4CAF50" },
      { d: "M38 38C28 30 28 18 38 14C46 20 44 30 38 38Z", fill: "#388E3C" },
      { d: "M54 32C46 22 48 12 56 10C62 16 60 26 54 32Z", fill: "#4CAF50" },
      { d: "M74 32C82 22 80 12 72 10C66 16 68 26 74 32Z", fill: "#4CAF50" },
      { d: "M90 38C100 30 100 18 90 14C82 20 84 30 90 38Z", fill: "#388E3C" },
      { d: "M104 46C116 42 118 30 106 28C98 32 98 40 104 46Z", fill: "#4CAF50" },
      { d: "M32 36A4 4 0 1 1 31.99 36Z", fill: "#E53935" },
      { d: "M48 28.5A3.5 3.5 0 1 1 47.99 28.5Z", fill: "#C62828" },
      { d: "M64 19.5A4.5 4.5 0 1 1 63.99 19.5Z", fill: "#E53935" },
      { d: "M80 28.5A3.5 3.5 0 1 1 79.99 28.5Z", fill: "#C62828" },
      { d: "M96 36A4 4 0 1 1 95.99 36Z", fill: "#E53935" },
      { d: "M60 31C50 25 46 35 58 35Z", fill: "#FFD54F" },
      { d: "M68 31C78 25 82 35 70 35Z", fill: "#FFD54F" },
      { d: "M61 36Q55 44 48 48Q54 45 63 38Z", fill: "#FFA000" },
      { d: "M67 36Q73 44 80 48Q74 45 65 38Z", fill: "#FFA000" },
      {
        d: "M64 28C67 28 69 30 69 33C69 36 67 38 64 38C61 38 59 36 59 33C59 30 61 28 64 28Z",
        fill: "#FFC107",
      },
    ],
    eyes: { cx: [50, 78], cy: 68, width: 12, height: 26, tilt: 4 },
  },
  column: {
    name: "Column",
    tinted: true,
    motion: 8,
    under: [
      { d: "M20 114H108C111 114 111 122 108 122H20C17 122 17 114 20 114Z", fill: "deep" },
      {
        d: "M25 105C25 103 27 102 30 102H98C101 102 103 103 103 105C103 110 101 114 97 114H31C27 114 25 110 25 105Z",
        fill: "light",
      },
      { d: "M32 34H96L100 103H28Z", fill: "body" },
      {
        d: "M34 44L31 99M94 44L97 99M44 91V99M57 91V99M71 91V99M84 91V99",
        stroke: "deep",
        width: 3,
        cap: "round",
      },
      {
        d: "M38 58C38 45 48 42 64 42C80 42 90 45 90 58V82C90 86 86 88 81 88H47C42 88 38 86 38 82Z",
        fill: "deep",
      },
      { d: "M36 34C46 40 82 40 92 34C92 40 82 43 64 43C46 43 36 40 36 34Z", fill: "deep" },
      {
        d: "M26 15H102C115 15 122 22 122 30C122 39 113 44 104 44C95 44 89 39 90 32C90 35 80 37 64 37C48 37 38 35 38 32C39 39 33 44 24 44C15 44 6 39 6 30C6 22 13 15 26 15Z",
        fill: "body",
      },
      {
        d: "M24 39C18 39 12 35 12 29C12 23 18 19 25 19C31 19 35 23 35 28C35 32 31 34 27 34C24 34 22 32 23 29M104 39C110 39 116 35 116 29C116 23 110 19 103 19C97 19 93 23 93 28C93 32 97 34 101 34C104 34 106 32 105 29",
        stroke: "deep",
        width: 3.5,
        cap: "round",
      },
      { d: "M22 8H106C109 8 110 15 106 15H22C18 15 19 8 22 8Z", fill: "light" },
    ],
    over: [
      { d: "M11 25C10 28 11 32 15 35", stroke: "#FFFFFF", width: 3.5, opacity: 0.65, cap: "round" },
    ],
    eyes: { cx: [52, 76], cy: 66, width: 11, height: 24, tilt: 0 },
  },
  hooded: {
    name: "Hooded",
    tinted: true,
    darkFace: true,
    motion: 1,
    under: [
      {
        d: "M64 7C67 7 73 12 83 22C97 36 110 56 112 84C114 100 116 112 114 117C112 119 100 120 64 120C28 120 16 119 14 117C12 112 14 100 16 84C18 56 31 36 45 22C55 12 61 7 64 7Z",
        fill: "body",
      },
      { d: "M56 120L64 96L72 120Z", fill: "deep", stroke: "none" },
      {
        d: "M16 80C26 91 44 96 64 96C84 96 102 91 112 80",
        stroke: "deep",
        width: 3.5,
        cap: "round",
      },
      { d: "M38 96C36 104 34 112 33 120", stroke: "deep", width: 3, cap: "round" },
      { d: "M90 96C92 104 94 112 95 120", stroke: "deep", width: 3, cap: "round" },
      { d: "M64 7L64 26", stroke: "deep", width: 3, cap: "round" },
      {
        d: "M64 27C75 27 97 39 97 62C97 82 81 88 64 88C47 88 31 82 31 62C31 39 53 27 64 27Z",
        fill: "light",
        stroke: "deep",
        width: 3,
      },
      {
        d: "M64 34C73 34 90 44 90 62C90 77 77 82 64 82C51 82 38 77 38 62C38 44 55 34 64 34Z",
        fill: "#251F2C",
        stroke: "none",
      },
      { d: "M64 86L70 91L64 96L58 91Z", fill: "#F5BA38", stroke: "#A06810", width: 2.5 },
      { d: "M64 88.5L67 91L64 93.5L61 91Z", fill: "#E84438", stroke: "none" },
    ],
    over: [
      { d: "M28 50C26 42 30 32 40 24", stroke: "#FFFFFF", width: 4.5, opacity: 0.6, cap: "round" },
    ],
    eyes: { cx: [51, 77], cy: 60, width: 12, height: 26, tilt: 0 },
  },
  scutum: {
    name: "Shield",
    tinted: true,
    motion: 2,
    under: [
      {
        d: "M30 10 Q64 7 98 10 C108 11 112 18 112 28 L112 100 C112 110 108 117 98 118 Q64 121 30 118 C20 117 16 110 16 100 L16 28 C16 18 20 11 30 10 Z",
        fill: "#E5A429",
      },
      {
        d: "M32 16 Q64 13 96 16 C104 17 106 22 106 30 L106 98 C106 106 104 111 96 112 Q64 115 32 112 C24 111 22 106 22 98 L22 30 C22 22 24 17 32 16 Z",
        fill: "body",
      },
      {
        d: "M50 75 L39 69 L43 68 L34 61 M78 75 L89 69 L85 68 L94 61 M50 88 L39 94 L43 95 L34 103 M78 88 L89 94 L85 95 L94 103",
        stroke: "#F3B939",
        width: 4,
        cap: "round",
      },
      {
        d: "M50 78 C36 74 27 75 23 79 C22 81 25 83 31 82 C25 85 26 88 29 89 C35 90 43 87 49 85 Z M78 78 C92 74 101 75 105 79 C106 81 103 83 97 82 C103 85 102 88 99 89 C93 90 85 87 79 85 Z",
        fill: "#E5A429",
      },
      {
        d: "M64 66 C73 73 75 75 82 82 C75 89 73 91 64 98 C55 91 53 89 46 82 C53 75 55 73 64 66 Z",
        fill: "#D99726",
      },
      { d: "M64 72 A10 10 0 1 1 63.9 72 Z", fill: "#F9DC5C" },
    ],
    over: [
      { d: "M28 24 C26 32 26 42 27 50", stroke: "#FFFFFF", width: 4, opacity: 0.6, cap: "round" },
      { d: "M61 77 A4 4 0 0 1 67 77", stroke: "#FFFFFF", width: 2.5, opacity: 0.75, cap: "round" },
    ],
    eyes: { cx: [50, 78], cy: 45, width: 12, height: 26, tilt: 0 },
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
    tinted: true,
    darkFace: true,
    motion: 3,
    under: [
      {
        d: "M64 8 C95 8 120 33 120 64 C120 95 95 120 64 120 C33 120 8 95 8 64 C8 33 33 8 64 8 Z",
        fill: "deep",
        width: 3.5,
      },
      {
        d: "M64 11 C93 11 117 35 117 64 C117 93 93 117 64 117 C35 117 11 93 11 64 C11 35 35 11 64 11 Z",
        fill: "light",
        stroke: "deep",
        width: 2.5,
      },
      {
        d: "M64 16 C90 16 112 38 112 64 C112 90 90 112 64 112 C38 112 16 90 16 64 C16 38 38 16 64 16 Z",
        fill: "body",
        stroke: "none",
      },
      {
        d: "M64 18.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0 -7ZM85 24.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0 -7ZM100 39.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0 -7ZM106 60.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0 -7ZM100 81.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0 -7ZM85 96.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0 -7ZM64 102.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0 -7ZM43 96.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0 -7ZM28 81.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0 -7ZM22 60.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0 -7ZM28 39.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0 -7ZM43 24.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0 -7Z",
        fill: "light",
        stroke: "deep",
        width: 2,
      },
      {
        d: "M64 26 C85 26 102 43 102 64 C102 85 85 102 64 102 C43 102 26 85 26 64 C26 43 43 26 64 26 Z",
        fill: "body",
        stroke: "deep",
        width: 2.5,
      },
      {
        d: "M64 30 C83 30 98 45 98 64 C98 83 83 98 64 98 C45 98 30 83 30 64 C30 45 45 30 64 30 Z",
        fill: "deep",
        width: 2,
      },
    ],
    over: [
      {
        d: "M30 46 C34 32 44 22 58 17",
        stroke: "#FFFFFF",
        width: 4.5,
        opacity: 0.65,
        cap: "round",
      },
    ],
    eyes: { cx: [51, 77], cy: 64, width: 12, height: 25, tilt: 4 },
  },
  temple: {
    name: "Temple",
    tinted: true,
    darkFace: true,
    motion: 8,
    under: [
      {
        d: "M12 110 H116 C119 110 121 112 121 115 V117 C121 120 119 122 116 122 H12 C9 122 7 120 7 117 V115 C7 112 9 110 12 110 Z",
        fill: "deep",
      },
      {
        d: "M18 100 H110 C113 100 115 102 115 105 V107 C115 110 113 112 110 112 H18 C15 112 13 110 13 107 V105 C13 102 15 100 18 100 Z",
        fill: "body",
      },
      { d: "M22 50 H106 V102 H22 Z", fill: "deep" },
      { d: "M41 102 V72 C41 59 51 50 64 50 C77 50 87 59 87 72 V102 Z", fill: "#6D0E25" },
      {
        d: "M17 50 H39 C41 50 42 52 41 54 L39 56 H37 V96 H39 L41 98 C42 100 41 102 39 102 H17 C15 102 14 100 15 98 L17 96 H19 V56 H17 L15 54 C14 52 15 50 17 50 Z",
        fill: "light",
      },
      {
        d: "M89 50 H111 C113 50 114 52 113 54 L111 56 H109 V96 H111 L113 98 C114 100 113 102 111 102 H89 C87 102 86 100 87 98 L89 96 H91 V56 H89 L87 54 C86 52 87 50 89 50 Z",
        fill: "light",
      },
      { d: "M28 62 V90 M100 62 V90", stroke: "deep", width: 3, cap: "round" },
      {
        d: "M13 43 H115 C117 43 119 45 119 47.5 C119 50 117 52 115 52 H13 C11 52 9 50 9 47.5 C9 45 11 43 13 43 Z",
        fill: "body",
      },
      {
        d: "M64 5 C67 5 69 7 69 10 C69 11 68 12 67 13 L64 15 L61 13 C60 12 59 11 59 10 C59 7 61 5 64 5 Z",
        fill: "light",
      },
      {
        d: "M7 43 C6 41 8 38 12 36 L58 9 C62 6 66 6 70 9 L116 36 C120 38 122 41 121 43 C120 45 118 46 115 46 H13 C10 46 8 45 7 43 Z",
        fill: "body",
      },
      { d: "M24 40 L64 15 L104 40 Z", fill: "light" },
      {
        d: "M64 24 C67.3 24 70 26.7 70 30 C70 33.3 67.3 36 64 36 C60.7 36 58 33.3 58 30 C58 26.7 60.7 24 64 24 Z",
        fill: "body",
      },
    ],
    over: [{ d: "M25 33 L52 17", stroke: "#FFFFFF", width: 4, opacity: 0.6, cap: "round" }],
    eyes: { cx: [53, 75], cy: 77, width: 11, height: 22, tilt: 0 },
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
    tinted: true,
    motion: 6,
    under: [
      {
        d: "M46 108 L41 120 C41 122 45 123 64 123 C83 123 87 122 87 120 L82 108 Z",
        fill: "deep",
      },
      { d: "M52 22 C10 20 8 62 38 64 C42 64 43 59 39 57 C22 53 20 28 52 28 Z", fill: "body" },
      {
        d: "M76 22 C118 20 120 62 90 64 C86 64 85 59 89 57 C106 53 108 28 76 28 Z",
        fill: "body",
      },
      {
        d: "M42 16 C42 10 50 7 64 7 C78 7 86 10 86 16 C86 21 80 23 76 24 L75 36 C89 40 99 52 99 68 C99 88 88 104 74 112 L54 112 C40 104 29 88 29 68 C29 52 39 40 53 36 L52 24 C48 23 42 21 42 16 Z",
        fill: "body",
      },
      {
        d: "M48 14 C48 11 55 9 64 9 C73 9 80 11 80 14 C80 16 73 17 64 17 C55 17 48 16 48 14 Z",
        fill: "#4A1A0B",
        stroke: "none",
      },
      {
        d: "M50 24 C56 26 72 26 78 24 L77 28 C71 30 57 30 51 28 Z",
        fill: "deep",
        stroke: "none",
      },
      {
        d: "M34 45 C43 40 53 38 64 38 C75 38 85 40 94 45 L97 52 C86 47 75 45 64 45 C53 45 42 47 31 52 Z",
        fill: "deep",
        stroke: "none",
      },
      {
        d: "M33 52 C43 47 53 45 64 45 C75 45 85 47 95 52 L96 55 C86 50 75 48 64 48 C53 48 42 50 32 55 Z",
        fill: "light",
        stroke: "none",
      },
      {
        d: "M37 92 C45 98 54 101 64 101 C74 101 83 98 91 92 L89 97 C81 103 73 106 64 106 C55 106 47 103 39 97 Z",
        fill: "deep",
        stroke: "none",
      },
    ],
    over: [
      {
        d: "M36 58 C34 66 35 76 39 84",
        stroke: "#FFFFFF",
        width: 4.5,
        opacity: 0.55,
        cap: "round",
      },
    ],
    eyes: { cx: [52, 76], cy: 70, width: 11, height: 22, tilt: 0 },
  },
  aquila: {
    name: "Eagle",
    tinted: true,
    motion: 0,
    under: [
      {
        d: "M48 76L36 104C35 110 42 114 48 110L56 114L64 116L72 114L80 110C86 114 93 110 92 104L80 76Z",
        fill: "deep",
      },
      {
        d: "M44 62C34 50 24 38 10 32C7 31 6 36 9 40C14 47 19 50 14 53C9 52 8 57 11 62C17 68 22 70 18 74C15 74 16 80 22 81C32 84 40 76 46 70Z",
        fill: "body",
      },
      {
        d: "M84 62C94 50 104 38 118 32C121 31 122 36 119 40C114 47 109 50 114 53C119 52 120 57 117 62C111 68 106 70 110 74C113 74 112 80 106 81C96 84 88 76 82 70Z",
        fill: "body",
      },
      { d: "M44 64C34 54 26 46 18 42C22 52 28 58 24 64C30 70 38 72 44 68Z", fill: "light" },
      { d: "M84 64C94 54 102 46 110 42C106 52 100 58 104 64C98 70 90 72 84 68Z", fill: "light" },
      {
        d: "M42 100C38 105 37 112 42 115C46 117 48 112 50 115C54 117 56 112 58 108C60 102 54 98 48 98C45 98 43 99 42 100Z",
        fill: "#F08418",
      },
      {
        d: "M86 100C90 105 91 112 86 115C82 117 80 112 78 115C74 117 72 112 70 108C68 102 74 98 80 98C83 98 85 99 86 100Z",
        fill: "#F08418",
      },
      {
        d: "M40 60C34 76 36 94 46 102C54 107 74 107 82 102C92 94 94 76 88 60C76 66 52 66 40 60Z",
        fill: "body",
      },
      {
        d: "M46 64C42 78 44 94 52 100C58 104 70 104 76 100C84 94 86 78 82 64C74 69 54 69 46 64Z",
        fill: "light",
      },
      {
        d: "M42 68C38 76 44 83 52 81C58 86 70 86 76 81C84 83 90 76 86 68C76 74 52 74 42 68Z",
        fill: "#FFFFFF",
      },
      {
        d: "M64 9C59 9 55 13 52 16C48 14 42 16 38 20C30 25 24 35 25 46C20 50 19 56 24 61C22 66 27 71 34 70C42 76 53 78 64 78C75 78 86 76 94 70C101 71 106 66 104 61C109 56 108 50 103 46C104 35 98 25 90 20C86 16 80 14 76 16C73 13 69 9 64 9Z",
        fill: "body",
      },
      { d: "M57 56C61 58 67 58 71 56C69 62 67 65 64 66C61 65 59 62 57 56Z", fill: "#D46812" },
      {
        d: "M58 40C62 38 66 38 70 40C74 46 76 52 74 57C69 57 67 62 66 67C65 71 64.5 73 64 73C63.5 73 63 71 62 67C61 62 59 57 54 57C52 52 54 45 58 40Z",
        fill: "#F58C18",
      },
    ],
    over: [
      { d: "M38 20C44 15 54 12 62 13", stroke: "#FFFFFF", width: 4, opacity: 0.6, cap: "round" },
    ],
    eyes: { cx: [48, 80], cy: 41, width: 12, height: 24, tilt: 0 },
  },
  // The personal assistant alone: a little household spirit holding a flame.
  lar: {
    name: "Lar",
    tinted: true,
    motion: 5,
    under: [
      // The arm raised to carry the flame.
      { d: "M78 70C86 74 94 72 98 62L112 66C108 84 94 92 78 88Z", fill: "body" },
      { d: "M32 116C32 111 48 111 48 116C48 123 32 123 32 116Z", fill: "deep" },
      { d: "M62 116C62 111 78 111 78 116C78 123 62 123 62 116Z", fill: "deep" },
      // The short flared tunic of a dancing Lar.
      {
        d: "M32 82C28 96 20 104 12 110C20 119 32 117 40 111C46 119 64 119 70 111C78 117 90 119 98 110C90 104 82 96 78 82Z",
        fill: "light",
        stroke: "deep",
      },
      {
        d: "M55 24C80 24 92 40 92 60C92 84 77 94 55 94C33 94 18 84 18 60C18 40 30 24 55 24Z",
        fill: "body",
      },
      { d: "M31 87C46 95 64 95 79 87L81 96C65 105 45 105 29 96Z", fill: "#F5BA38" },
      { d: "M97 61C97 54 113 54 113 61C113 70 97 70 97 61Z", fill: "light", stroke: "deep" },
      { d: "M92 47H118C117 55 112 59 105 59C98 59 93 55 92 47Z", fill: "#E5A93C" },
      {
        d: "M105 3C104 15 92 21 93 33C94 42 99 46 105 46C113 46 119 41 119 32C119 26 116 22 115 17C113 21 112 23 109 24C112 15 110 8 105 3Z",
        fill: "#FF6D00",
      },
      {
        d: "M106 22C104 30 100 32 101 38C101 43 103 45 106 45C110 45 112 42 112 37C112 31 108 29 106 22Z",
        fill: "#FFC700",
        stroke: "none",
      },
    ],
    over: [
      leaf(53, 27, 192),
      leaf(42, 31, 210),
      leaf(57, 27, -12),
      leaf(68, 31, 30),
      { d: "M55 22A5 5 0 1 1 54.99 22Z", fill: "#F5BA38", width: 2 },
      glint("M27 58C28 49 31 43 36 39"),
    ],
    eyes: { cx: [43, 67], cy: 62, width: 11, height: 23, tilt: 0 },
  },
  bean: {
    name: "Lamp",
    tinted: true,
    motion: 6,
    under: [
      { d: "M42 98 L38 106 C38 109 47 112 58 112 C69 112 78 109 78 106 L74 98 Z", fill: "deep" },
      { d: "M38 48 C12 48 10 82 38 82 L38 71 C22 71 22 59 38 59 Z", fill: "deep" },
      {
        d: "M44 42 C50 36 66 36 74 42 C84 46 96 52 108 55 C116 57 116 67 108 70 C98 73 90 80 84 88 C80 96 74 103 68 103 C58 104 48 104 44 102 C32 98 26 88 26 72 C26 56 34 44 44 42 Z",
        fill: "body",
      },
      {
        d: "M36 45 C36 37 46 33 58 33 C70 33 80 37 80 45 C80 53 70 57 58 57 C46 57 36 53 36 45 Z",
        fill: "deep",
      },
      {
        d: "M55 45 C55 43 56.3 42 58 42 C59.7 42 61 43 61 45 C61 47 59.7 48 58 48 C56.3 48 55 47 55 45 Z",
        fill: "#3D1A08",
        stroke: "none",
      },
      {
        d: "M99 60 C99 56 104 54 108 54 C112 54 115 56 115 60 C115 64 112 66 108 66 C104 66 99 64 99 60 Z",
        fill: "#3D1A08",
        stroke: "none",
      },
      {
        d: "M98 56 C90 46 92 30 102 12 C104 8 106 8 105 12 C103 20 116 32 114 46 C112 54 108 57 98 56 Z",
        fill: "#FF6D00",
      },
      {
        d: "M100 54 C95 46 96 34 102 22 C105 30 111 38 109 48 C108 53 105 55 100 54 Z",
        fill: "#FFC700",
        stroke: "none",
      },
      {
        d: "M101 50 C99 44 100 36 103 30 C105 36 107 44 105 50 C104 52 102 52 101 50 Z",
        fill: "#FFF4B3",
        stroke: "none",
      },
    ],
    over: [
      { d: "M33 60 C32 52 37 46 44 44", stroke: "#FFFFFF", width: 4, opacity: 0.55, cap: "round" },
    ],
    eyes: { cx: [45, 69], cy: 72, width: 11, height: 24, tilt: 3 },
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
  const paleBody = source.tinted && !source.darkFace && botEyeTone(body) === "dark";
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
