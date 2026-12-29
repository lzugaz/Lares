import type { PageAppIconPage, PageAppIconShape } from "@lares/page-kit/app-icon";

/** The page's app icon as a PNG square of `size` pixels. */
export async function renderPageAppIconPng(
  page: PageAppIconPage,
  size: number,
  shape: PageAppIconShape,
): Promise<Uint8Array<ArrayBuffer>> {
  const [{ pageAppIconSvg }, { pageIconDrawing }, { default: sharp }] = await Promise.all([
    import("@lares/page-kit/app-icon"),
    import("@lares/page-kit/app-icon-drawing"),
    import("sharp"),
  ]);
  const svg = pageAppIconSvg(page, await pageIconDrawing(page.icon), shape);
  const png = await sharp(Buffer.from(svg), { density: (72 * size) / 1024 })
    .resize(size, size)
    .png()
    .toBuffer();
  return Uint8Array.from(png);
}
