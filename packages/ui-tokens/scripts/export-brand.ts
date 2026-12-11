import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import {
  renderPlaster,
  renderRelief,
  renderSilhouette,
  renderSmall,
  renderTile,
} from "./render-icon.ts";

const root = new URL("../../../", import.meta.url);
const path = (name: string) => fileURLToPath(new URL(name, root));

// The plaster tile with the shrine in relief is the one source; see render-icon.ts.
const square = await renderTile();
await writeFile(path("packages/ui-tokens/assets/Lares.icon/Assets/lares.png"), square);

const mask = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" rx="200" fill="white"/></svg>',
);
async function roundedCorners(input: Buffer) {
  return sharp(input)
    .composite([{ input: mask, blend: "dest-in" }])
    .png()
    .toBuffer();
}
const rounded = await roundedCorners(square);

// Under 64 pixels the relief shading blurs away, so small marks are drawn bolder.
const SMALL = 64;
async function mark(size: number, corners: boolean) {
  if (size >= SMALL)
    return sharp(corners ? rounded : square)
      .resize(size, size)
      .png()
      .toBuffer();
  const small = await renderSmall(size);
  if (!corners) return small;
  const radius = Math.round(size * 0.195);
  const clip = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}" fill="white"/></svg>`,
  );
  return sharp(small)
    .composite([{ input: clip, blend: "dest-in" }])
    .png()
    .toBuffer();
}

async function png(name: string, size: number, corners: boolean) {
  await writeFile(path(name), await mark(size, corners));
}

// PNG frames in ICO are supported by modern Windows and browser favicon loaders.
async function ico(name: string, sizes: number[]) {
  const frames = await Promise.all(sizes.map((size) => mark(size, true)));
  const header = Buffer.alloc(6 + frames.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  frames.forEach((frame, index) => {
    const entry = 6 + index * 16;
    const size = sizes[index] ?? 0;
    header[entry] = header[entry + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(frame.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += frame.length;
  });
  await writeFile(path(name), Buffer.concat([header, ...frames]));
}

for (const app of ["web", "www"]) {
  const publicDir = `apps/${app}/public`;
  await png(`${publicDir}/favicon-16x16.png`, 16, true);
  await png(`${publicDir}/favicon-32x32.png`, 32, true);
  await png(`${publicDir}/favicon.png`, 128, true);
  await png(`${publicDir}/apple-touch-icon.png`, 180, false);
  await png(`${publicDir}/icon-192.png`, 192, false);
  await png(`${publicDir}/icon-512.png`, 512, false);
  await ico(`${publicDir}/favicon.ico`, [16, 32, 48]);
}
await mkdir(path("apps/www/public/brand"), { recursive: true });
await png("apps/www/public/brand/rakazo-mark.png", 256, true);
// The site header shows the mark at 36px; 72px covers 2x screens.
await sharp(await mark(72, true))
  .webp({ quality: 90 })
  .toFile(path("apps/www/public/brand/rakazo-mark-72.webp"));
await png("apps/mobile/assets/favicon.png", 128, true);
await png("apps/mobile/assets/app-mark.png", 192, false);
await png("apps/desktop/assets/icon.png", 1024, false);
await ico("apps/desktop/assets/icon.ico", [16, 32, 48, 64, 128, 256]);

// The pre-Tahoe Dock shape: a rounded plate inset from the canvas, with a soft shadow below it.
const PLATE = 824;
const INSET = (1024 - PLATE) / 2;
const plateMask = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${PLATE}" height="${PLATE}"><rect width="${PLATE}" height="${PLATE}" rx="184" fill="white"/></svg>`,
);
const dockShadow = await sharp(
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect x="${INSET}" y="${INSET + 12}" width="${PLATE}" height="${PLATE}" rx="184" fill="black" fill-opacity="0.45"/></svg>`,
  ),
)
  .blur(16)
  .png()
  .toBuffer();
const plate = await sharp(square)
  .resize(PLATE, PLATE)
  .composite([{ input: plateMask, blend: "dest-in" }])
  .png()
  .toBuffer();
await sharp(dockShadow)
  .composite([{ input: plate, top: INSET, left: INSET }])
  .png()
  .toFile(path("apps/desktop/assets/icon-macos.png"));

// Mobile: an opaque square, and Android's adaptive layers (the system supplies the mask).
await sharp(square).removeAlpha().png().toFile(path("apps/mobile/assets/icon.png"));
await sharp(await renderPlaster())
  .removeAlpha()
  .png()
  .toFile(path("apps/mobile/assets/icon-background.png"));
const relief = await renderRelief();
await sharp(relief).toFile(path("apps/mobile/assets/adaptive-icon.png"));
// The splash shows the relief alone, so it sits on either splash colour.
await sharp(relief)
  .resize(620, 620)
  .extend({ top: 202, bottom: 202, left: 202, right: 202, background: "transparent" })
  .png()
  .toFile(path("apps/mobile/assets/splash-icon.png"));

// Themed and notification icons are alpha silhouettes: white where the shrine is solid.
const silhouette = await renderSilhouette();
async function whiteAlpha(size: number) {
  const alpha = await sharp(silhouette).resize(size, size).extractChannel("red").toBuffer();
  return sharp({ create: { width: size, height: size, channels: 3, background: "white" } })
    .joinChannel(alpha)
    .png()
    .toBuffer();
}
await writeFile(path("apps/mobile/assets/monochrome-icon.png"), await whiteAlpha(1024));
await writeFile(path("apps/mobile/assets/notification-icon.png"), await whiteAlpha(72));
