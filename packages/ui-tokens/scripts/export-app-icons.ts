import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = new URL("../../../", import.meta.url);
const path = (name: string) => fileURLToPath(new URL(name, root));
const square = path("apps/mobile/assets/icon.png");

for (const dir of [
  "apps/desktop/assets/app-icons",
  "apps/mobile/assets/app-icons",
  "apps/web/public/app-icons",
]) {
  await mkdir(path(dir), { recursive: true });
}
// The desktop app restores its own icon at runtime from these. The Dock file is the packaged one.
await sharp(path("apps/desktop/assets/icon-macos.png"))
  .resize(512)
  .png()
  .toFile(path("apps/desktop/assets/app-icons/default-macos.png"));
await sharp(square).resize(256).png().toFile(path("apps/desktop/assets/app-icons/default.png"));
// iPhone home screen icons top out at 60pt @3x, so 180px is the largest any device draws.
await sharp(square).resize(180).png().toFile(path("apps/mobile/assets/app-icons/default.png"));
await sharp(square)
  .resize(128)
  .webp({ quality: 88 })
  .toFile(path("apps/web/public/app-icons/default.webp"));
