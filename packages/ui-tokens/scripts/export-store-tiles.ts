// The Microsoft Store package's tiles, taskbar and Start icons, made from the desktop icon.
// Run with `pnpm --filter @lares/ui-tokens export:store-tiles` after `export:brand`.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = new URL("../../../", import.meta.url);
const path = (name: string) => fileURLToPath(new URL(name, root));
const source = path("apps/desktop/assets/icon.png");
const out = path("apps/desktop/assets/appx/");

/** The shrine fills the middle of the icon; small sizes crop to it so it still reads. */
const MARK = { left: 152, top: 152, width: 720, height: 720 };

/** Transparent corners, so an icon drawn without a plate is not a box on the taskbar. */
async function rounded(input: Buffer, size: number) {
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${size * 0.195}" fill="white"/></svg>`,
  );
  return sharp(input)
    .ensureAlpha()
    .composite([{ input: mask, blend: "dest-in" }])
    .png()
    .toBuffer();
}

async function square(size: number, small: boolean) {
  const image = sharp(source);
  if (small) image.extract(MARK);
  return image.resize(size, size).png().toBuffer();
}

/** The icon in the middle, its own plaster carried out to the sides without a seam. */
async function wide(width: number, height: number) {
  const side = Math.floor((width - height) / 2);
  const icon = await square(height, false);
  // The sides are the icon's edges stretched, then blurred so their grain does not streak.
  const plaster = await sharp(
    await sharp(icon)
      .extend({ left: side, right: width - height - side, extendWith: "copy" })
      .png()
      .toBuffer(),
  )
    .blur(height / 16)
    .png()
    .toBuffer();
  const feather = Math.round(height * 0.12);
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${height}" height="${height}"><linearGradient id="g"><stop offset="0" stop-color="white" stop-opacity="0"/><stop offset="${feather / height}" stop-color="white"/><stop offset="${1 - feather / height}" stop-color="white"/><stop offset="1" stop-color="white" stop-opacity="0"/></linearGradient><rect width="${height}" height="${height}" fill="url(#g)"/></svg>`,
  );
  const soft = await sharp(icon)
    .ensureAlpha()
    .composite([{ input: mask, blend: "dest-in" }])
    .png()
    .toBuffer();
  return sharp(plaster)
    .composite([{ input: soft, left: side, top: 0 }])
    .png()
    .toBuffer();
}

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
/** The certification kit refuses a tile of 200 KB or more, which the icon's grain reaches. */
async function save(name: string, data: Buffer) {
  const small =
    data.length < 200_000
      ? data
      : await sharp(data).median(5).png({ palette: true, dither: 0 }).toBuffer();
  await writeFile(`${out}${name}`, small);
}

const SCALES = [100, 125, 150, 200, 400];
for (const scale of SCALES) {
  const at = (size: number) => Math.round((size * scale) / 100);
  await save(`StoreLogo.scale-${scale}.png`, await square(at(50), true));
  await save(
    `Square44x44Logo.scale-${scale}.png`,
    await rounded(await square(at(44), true), at(44)),
  );
  await save(`Square150x150Logo.scale-${scale}.png`, await square(at(150), false));
  await save(`Wide310x150Logo.scale-${scale}.png`, await wide(at(310), at(150)));
}
// The taskbar, Start's list and Alt+Tab ask for these by pixel size, and draw them unplated.
for (const size of [16, 24, 32, 48, 256]) {
  const icon = await rounded(await square(size, true), size);
  for (const form of ["", "_altform-unplated", "_altform-lightunplated"])
    await save(`Square44x44Logo.targetsize-${size}${form}.png`, icon);
}
