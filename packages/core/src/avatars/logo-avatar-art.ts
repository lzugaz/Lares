import type { AvatarEyes } from "./avatar-shape.js";

export const LOGO_AVATAR_VIEWBOX = "0 0 100 100";

/** The body (and the eyes on it) sits this far down its plate. */
export const LOGO_AVATAR_BODY_Y = 9;

/** Round eyes on the visor, in the body's own coordinates. */
export const LOGO_AVATAR_EYES: AvatarEyes = {
  width: 10.4,
  height: 10.4,
  leftCx: 39.5,
  rightCx: 60.5,
  cy: 50.5,
};

/** Eyes glow in a pale tint of the body, so they read on the dark visor. */
export function logoAvatarEyeInk(bodyColor: string): string {
  return mixHex(bodyColor, "#ffffff", 0.55);
}

/** The Lares mascot: a capsule in a centurion's helmet. */
export const LOGO_BODY_PATH = "M17 108V56A33 33 0 0 1 83 56V108Z";

/** Helmet and face pieces, in the body's own coordinates. */
export const LOGO_HELMET = {
  /** The plume, drawn behind the head in a deeper shade of the body. */
  crest: "M44 26C40.5 17 38 9 37.5 2.5Q50 -2.5 62.5 1.5C71 5 76.5 14 77.5 33L66 32L57 27Z",
  crestStrokes: "M47 22L43 5.5M50 22L49.5 2M53 22L56 3M56.5 22L64 6M60 24L70 12",
  band: "M43 18.5H57V25.5H43Z",
  brow: "M23.5 40C27.5 31 34.5 26 43 24.5M57 24.5C65.5 26 72.5 31 76.5 40",
  visor:
    "M40 38H60A13 13 0 0 1 73 51V51A13 13 0 0 1 60 64H40A13 13 0 0 1 27 51V51A13 13 0 0 1 40 38Z",
  smile: "M46 56.5Q50 60 54 56.5",
  gold: "#E2B33F",
} as const;

/** The mascot without lighting or motion, for portraits rendered to a string. */
export function logoAvatarStaticMarkup(bodyColor: string): string {
  const paint = logoAvatarPaint(bodyColor);
  const { crest, crestStrokes, band, brow, visor, smile, gold } = LOGO_HELMET;
  const { leftCx, rightCx, cy, width, height } = LOGO_AVATAR_EYES;
  const eyes = [leftCx, rightCx]
    .map((cx) => `<ellipse cx="${cx}" cy="${cy}" rx="${width / 2}" ry="${height / 2}"/>`)
    .join("");
  return `<path d="${crest}" fill="${paint.crest}"/><path d="${crestStrokes}" fill="none" stroke="${paint.crestLight}" stroke-width="1.6" stroke-linecap="round"/><path d="${LOGO_BODY_PATH}" fill="${paint.base}"/><path d="${brow}" fill="none" stroke="${gold}" stroke-width="3.2" stroke-linecap="round"/><path d="${band}" fill="${gold}"/><path d="${visor}" fill="${paint.visor}"/><g fill="${paint.eye}">${eyes}</g><path d="${smile}" fill="none" stroke="${paint.eye}" stroke-width="1.7" stroke-linecap="round"/>`;
}

function mixHex(hex: string, toward: string, amount: number): string {
  const channels = (value: string) => {
    const full = value.length === 4 ? `#${[...value.slice(1)].map((c) => c + c).join("")}` : value;
    return [1, 3, 5].map((i) => Number.parseInt(full.slice(i, i + 2), 16));
  };
  const target = channels(toward);
  return `#${channels(hex)
    .map((v, i) =>
      Math.round(v + ((target[i] ?? v) - v) * amount)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** Shared vector paint palette for web SVG and react-native-svg. */
export function logoAvatarPaint(hex: string) {
  const full = hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join("")}` : hex;
  const rgb = [1, 3, 5].map((i) => Number.parseInt(full.slice(i, i + 2), 16));
  const shade = (factor: number) =>
    `#${rgb
      .map((v) =>
        Math.max(0, Math.min(255, Math.round(v * factor)))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")}`;
  return {
    base: shade(1),
    shadow: shade(0.72),
    crest: shade(0.75),
    crestLight: mixHex(full, "#ffffff", 0.35),
    visor: shade(0.32),
    eye: logoAvatarEyeInk(full),
  };
}

/** Capsule lighting shared by web and native: the right side turns darker, the crown catches light. */
export const LOGO_AVATAR_LIGHTING = {
  side: { gradientUnits: "userSpaceOnUse", x1: 17, y1: 0, x2: 83, y2: 0 },
  crown: {
    gradientUnits: "userSpaceOnUse",
    cx: 0,
    cy: 0,
    r: 1,
    gradientTransform: "matrix(30 0 0 24 40 26)",
    peak: 0.26,
  },
} as const;
