import sharp from "sharp";

/**
 * Draws the Lares mark as the website's carved plaster: the shrine is a raised relief on a
 * plaster tile, lit from the top left, with its niche cut back and a glossy wine flame. Three
 * layers are rendered separately (colour, light and shade, gloss) and blended with sharp, so
 * the result does not depend on an SVG renderer's blend modes.
 */
const SIZE = 1024;

// Shapes in 1024-pixel space; the mark is centred and sits inside Android's safe area.
const pediment = "M300 740V420L512 240L724 420V740Z";
const niche = "M392 740V590a120 120 0 0 1 240 0V740Z";
const flame =
  "M16 26c-2.2 0-3.4-1.5-3.4-3.3 0-2.2 2.2-3.4 2.7-5.6.5.8 1.2 1.2 1.7 2 .6-.7.6-1.5.6-2.2 1.3 1.4 2.4 3 2.4 5.1 0 1.9-1.4 4-4 4z";
const flameAt = "translate(512 712) scale(21) translate(-16 -26)";
const flutes = [316, 334, 352, 672, 690, 708]
  .map((x) => `<path d="M${x} 440V736" stroke-width="5"/>`)
  .join("");

type Layers = { tile: boolean; blank?: boolean };

const grow = (inner: string) =>
  `<g transform="translate(512 512) scale(1.1) translate(-512 -517)">${inner}</g>`;

const defs = `<filter id="soft" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="3"/></filter>`;

/** Heights as grey levels: black is the tile, white the top of the flame. */
function heightSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
<defs>${defs}</defs>
<rect width="${SIZE}" height="${SIZE}" fill="#000"/>
<g filter="url(#soft)">${grow(`
<path d="${pediment}" fill="#6a6a6a"/>
<rect x="250" y="730" width="524" height="64" rx="10" fill="#9a9a9a"/>
<rect x="296" y="430" width="84" height="304" fill="#8a8a8a"/>
<rect x="644" y="430" width="84" height="304" fill="#8a8a8a"/>
<path d="${niche}" fill="#303030"/>
<g stroke="#6a6a6a" fill="none">${flutes}</g>
<path d="M334 440L512 280L690 440" stroke="#454545" stroke-width="7" fill="none" stroke-linejoin="round"/>
<path d="${flame}" transform="${flameAt}" fill="#fff" stroke="#fff" stroke-width="0.6" stroke-linejoin="round"/>`)}
</g></svg>`;
}

function shadeSvg(mode: "diffuse" | "specular") {
  const light =
    mode === "diffuse"
      ? `<feDiffuseLighting in="bump" surfaceScale="11" diffuseConstant="1" lighting-color="#fff"><feDistantLight azimuth="225" elevation="48"/></feDiffuseLighting>
         <feColorMatrix type="matrix" values="1.3 0 0 0 0  0 1.3 0 0 0  0 0 1.3 0 0  0 0 0 0 1"/>`
      : `<feSpecularLighting in="bump" surfaceScale="28" specularConstant="1.1" specularExponent="24" lighting-color="#fff"><feDistantLight azimuth="225" elevation="42"/></feSpecularLighting>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
<defs><filter id="light" x="0" y="0" width="${SIZE}" height="${SIZE}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 0 0 0 0" result="h"/>
<feGaussianBlur in="h" stdDeviation="${mode === "diffuse" ? 3.4 : 9}" result="hb"/>
<feTurbulence type="fractalNoise" baseFrequency="0.6" numOctaves="3" seed="7" result="n"/>
<feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${mode === "diffuse" ? 0.03 : 0} 0 0 0 0" result="grain"/>
<feComposite in="hb" in2="grain" operator="arithmetic" k1="0" k2="1" k3="1" k4="${mode === "diffuse" ? -0.015 : 0}" result="bump"/>
${light}
</filter></defs>
<image href="data:image/svg+xml;base64,${Buffer.from(heightSvg()).toString("base64")}" width="${SIZE}" height="${SIZE}" filter="url(#light)"/>
</svg>`;
}

function colourSvg({ tile, blank }: Layers) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
<defs>
<linearGradient id="plaster" x1="0.2" y1="0" x2="0.8" y2="1"><stop offset="0" stop-color="#efebe3"/><stop offset="1" stop-color="#ddd7ca"/></linearGradient>
<linearGradient id="stone" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#eeeae1"/><stop offset="1" stop-color="#ddd7ca"/></linearGradient>
<radialGradient id="wine" cx="0.4" cy="0.62" r="0.7"><stop offset="0" stop-color="#b02a44"/><stop offset="0.55" stop-color="#8f1c34"/><stop offset="1" stop-color="#5e1020"/></radialGradient>
<filter id="blur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="16"/></filter>
<filter id="blurS" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="7"/></filter>
<filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.7" numOctaves="3" seed="3"/><feColorMatrix type="matrix" values="0 0 0 0 0.45  0 0 0 0 0.42  0 0 0 0 0.37  0 0 0 0.55 -0.12"/></filter>
</defs>
${tile ? `<rect width="${SIZE}" height="${SIZE}" fill="url(#plaster)"/><rect width="${SIZE}" height="${SIZE}" filter="url(#grain)" opacity="0.28"/>` : ""}
${
  blank
    ? ""
    : grow(`<g filter="url(#blur)" opacity="0.42" transform="translate(16 22)"><path d="${pediment}" fill="#4a3d33"/><rect x="250" y="730" width="524" height="64" rx="10" fill="#4a3d33"/></g>
<path d="${pediment}" fill="url(#stone)"/>
<rect x="250" y="730" width="524" height="64" rx="10" fill="url(#stone)"/>
<path d="${niche}" fill="#d5cec0"/>
<g filter="url(#blurS)" opacity="0.5" transform="translate(9 12)"><path d="${flame}" transform="${flameAt}" fill="#2a1a1a"/></g>
<path d="${flame}" transform="${flameAt}" fill="url(#wine)"/>`)
}
</svg>`;
}

async function render(svg: string) {
  return sharp(Buffer.from(svg), { density: 72 }).resize(SIZE, SIZE).png().toBuffer();
}

async function compose(layers: Layers) {
  const colour = await render(colourSvg(layers));
  if (layers.blank) return colour;
  const diffuse = await sharp(await render(shadeSvg("diffuse")))
    .removeAlpha()
    .toBuffer();
  const specular = await render(shadeSvg("specular"));
  // Gloss only on the flame: mask the highlight to the flame's own area.
  const flameMask = await render(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}">${grow(`<path d="${flame}" transform="${flameAt}" fill="#fff"/>`)}</svg>`,
  );
  const intensity = await sharp(specular).extractChannel("alpha").png().toBuffer();
  // Flat plaster reflects a little everywhere; keep only what the edges add.
  const gloss = await sharp(
    await sharp(intensity).linear(2.4, -105).toColourspace("srgb").png().toBuffer(),
  )
    .composite([{ input: flameMask, blend: "dest-in" }])
    .png()
    .toBuffer();
  const shaded = await sharp(colour)
    .composite([{ input: diffuse, blend: "multiply" }])
    .png()
    .toBuffer();
  const lit = await sharp(shaded)
    .composite([{ input: gloss, blend: "screen" }])
    .removeAlpha()
    .png()
    .toBuffer();
  if (layers.tile) return lit;
  // The shrine alone keeps the colour layer's own transparency, shadow included.
  const alpha = await sharp(colour).extractChannel("alpha").toBuffer();
  return sharp(lit).joinChannel(alpha).png().toBuffer();
}

/** The full square: plaster tile with the shrine in relief. */
export const renderTile = () => compose({ tile: true });
/** The shrine and its shadow alone, on transparency (splash and Android foreground). */
export const renderRelief = () => compose({ tile: false });
/** The plain plaster tile (Android background). */
export const renderPlaster = () => compose({ tile: true, blank: true });

/** Bold outline version for favicons: the relief shading turns to mush under 64 pixels. */
export function renderSmall(size: number) {
  const ink = "#3b352e";
  const line = size <= 24 ? 72 : 46;
  return sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${SIZE} ${SIZE}">
<defs><linearGradient id="p" x1="0.2" y1="0" x2="0.8" y2="1"><stop offset="0" stop-color="#efebe3"/><stop offset="1" stop-color="#ddd7ca"/></linearGradient></defs>
<rect width="${SIZE}" height="${SIZE}" fill="url(#p)"/>
${grow(`<g fill="none" stroke="${ink}" stroke-width="${line}" stroke-linecap="round" stroke-linejoin="round"><path d="M250 770H774M312 770V430L512 250L712 430V770"/>${size <= 24 ? "" : `<path d="M404 770V590a108 108 0 0 1 216 0V770"/>`}</g>
<path d="${flame}" transform="translate(512 740) scale(${size <= 24 ? 30 : 25}) translate(-16 -26)" fill="#a8233d"/>`)}
</svg>`),
    { density: 72 },
  )
    .resize(size, size)
    .png()
    .toBuffer();
}

/** Opaque-white silhouette of the shrine with the flame cut out, for themed and notification icons. */
export function renderSilhouette() {
  return sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
${grow(`<path d="${pediment}" fill="#fff"/><rect x="250" y="730" width="524" height="64" rx="10" fill="#fff"/>
<path d="${niche}" fill="#000"/><path d="${flame}" transform="${flameAt}" fill="#fff"/>`)}
</svg>`),
  )
    .resize(SIZE, SIZE)
    .png()
    .toBuffer();
}
