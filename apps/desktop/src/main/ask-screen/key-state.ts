import { getLogger } from "@lares/logging";
import koffi from "koffi";

/** CGEventSource's state for everything typed into this login session. */
const SESSION_STATE = 0;
/** GetAsyncKeyState's bit for a key that is down now. */
const DOWN = 0x8000;

/** Asks the system whether one key is down. Undefined where that cannot be told. */
export function keyStateReader(
  platform: NodeJS.Platform,
  load: typeof koffi.load = koffi.load,
): ((code: number) => boolean) | undefined {
  try {
    if (platform === "win32") {
      const state = load("user32.dll").func("int16_t __stdcall GetAsyncKeyState(int vKey)");
      return (code) => ((state(code) as number) & DOWN) !== 0;
    }
    if (platform === "darwin") {
      const state = load(
        "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
      ).func("bool CGEventSourceKeyState(int32_t state, uint16_t key)");
      return (code) => state(SESSION_STATE, code) as boolean;
    }
  } catch (error) {
    getLogger().warn("The Mercury shortcut cannot be held to talk", { error });
  }
  return undefined;
}
