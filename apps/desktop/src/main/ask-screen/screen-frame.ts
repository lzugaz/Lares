import type { DesktopAskScreenCapture } from "@lares/contracts";
import { SCREEN_SHARE_MAX_LONG_EDGE } from "@lares/core";

/** The parts of Electron's `desktopCapturer` source this reads. */
export interface CaptureSource {
  id: string;
  name: string;
  /** Window sources have ids like `window:123:0`, screens `screen:0:0`. */
  thumbnail: { isEmpty(): boolean };
}

/**
 * The window in front of Lares's own: sources are listed front to back, so it is the first one
 * with a picture that is not a window of this app. Undefined when none can be captured.
 */
export function pickFrontWindow<T extends CaptureSource>(
  windows: readonly T[],
  ownNames: readonly string[],
): T | undefined {
  return windows.find(
    (source) =>
      source.id.startsWith("window:") &&
      !source.thumbnail.isEmpty() &&
      source.name.trim() !== "" &&
      !ownNames.includes(source.name),
  );
}

export interface FrameCapturer {
  /** macOS asks before an app reads other windows; this asks once and answers. */
  screenAccess(): Promise<"granted" | "needed" | "not-required">;
  sources(
    types: Array<"window" | "screen">,
    size: { width: number; height: number },
  ): Promise<Array<CaptureSource & { thumbnail: JpegImage }>>;
  ownNames(): string[];
}

interface JpegImage {
  isEmpty(): boolean;
  getSize(): { width: number; height: number };
  resize(size: { width: number }): JpegImage;
  toJPEG(quality: number): Buffer;
}

function dataUrl(image: JpegImage): string {
  const { width, height } = image.getSize();
  const scale = Math.min(1, SCREEN_SHARE_MAX_LONG_EDGE / Math.max(width, height, 1));
  const fitted = scale < 1 ? image.resize({ width: Math.round(width * scale) }) : image;
  return `data:image/jpeg;base64,${fitted.toJPEG(60).toString("base64")}`;
}

/**
 * The window in front, or the whole screen when it cannot be captured. The picture lives only in
 * the returned value: nothing is written to disk.
 */
export async function captureFrontWindow(
  capturer: FrameCapturer,
): Promise<DesktopAskScreenCapture> {
  if ((await capturer.screenAccess()) === "needed")
    return { image: null, kind: "screen", needsPermission: true };
  const size = { width: SCREEN_SHARE_MAX_LONG_EDGE, height: SCREEN_SHARE_MAX_LONG_EDGE };
  try {
    const windows = await capturer.sources(["window"], size);
    const front = pickFrontWindow(windows, capturer.ownNames());
    if (front) return { image: dataUrl(front.thumbnail), kind: "window", needsPermission: false };
    const [screen] = await capturer.sources(["screen"], size);
    if (screen && !screen.thumbnail.isEmpty())
      return { image: dataUrl(screen.thumbnail), kind: "screen", needsPermission: false };
  } catch {
    // The system refused the capture: the box opens without a picture.
  }
  return { image: null, kind: "screen", needsPermission: false };
}
