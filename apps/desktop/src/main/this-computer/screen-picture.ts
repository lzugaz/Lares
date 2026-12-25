import { nativeImage } from "electron";

/** A window's picture made small enough for a model, or undefined when it holds nothing. */
export function fitScreenPicture(png: Buffer, maxDimension: number) {
  const image = nativeImage.createFromBuffer(png);
  const { width, height } = image.getSize();
  if (!width || !height) return undefined;
  const fitted = image.resize(width >= height ? { width: maxDimension } : { height: maxDimension });
  return { png: fitted.toPNG(), ...fitted.getSize() };
}
