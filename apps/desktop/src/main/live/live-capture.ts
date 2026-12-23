import {
  createFrameThrottle,
  fitScreenFrame,
  frameSignature,
  SCREEN_SHARE_SIGNATURE_SIDE,
} from "@lares/core";
import { bestEffort } from "@lares/logging";
import type { Display } from "electron";
import { desktopCapturer, screen } from "electron";

const INTERVAL_MS = 300;
const JPEG_QUALITY = 60;

/**
 * Looks at the display the person is on a few times a second and hands over a picture only when
 * it changed. Pictures live in memory only; Lares' own floating windows are kept out of them.
 */
export function startLiveCapture(send: (frame: string, display: Display) => void): () => void {
  const throttle = createFrameThrottle({ minIntervalMs: INTERVAL_MS });
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  async function capture() {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: fitScreenFrame(
        display.size.width * display.scaleFactor,
        display.size.height * display.scaleFactor,
      ),
    });
    const source = sources.find((entry) => entry.display_id === String(display.id)) ?? sources[0];
    if (stopped || !source || source.thumbnail.isEmpty()) return;
    const side = SCREEN_SHARE_SIGNATURE_SIDE * 2;
    const small = source.thumbnail.resize({ width: side, height: side }).toBitmap();
    if (!throttle.shouldSend(frameSignature(small, side, side), Date.now())) return;
    send(source.thumbnail.toJPEG(JPEG_QUALITY).toString("base64"), display);
  }

  async function tick() {
    await bestEffort("capture the screen for Live", capture());
    if (!stopped) timer = setTimeout(tick, INTERVAL_MS);
  }
  void tick();

  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
