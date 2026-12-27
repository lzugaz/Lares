import { getLogger } from "@lares/logging";
import koffi from "koffi";

/** CGEventSource's state for the hardware alone, and its key-down event type. */
const HID_SYSTEM_STATE = 1;
const KEY_DOWN = 10;

/**
 * Seconds since a key press that cannot have been the bot's, so typing is seen while it acts.
 * Undefined where that cannot be told.
 */
export function keyboardIdleSeconds(platform: NodeJS.Platform): (() => number) | undefined {
  // Windows counts the bot's own key presses too, so nothing there tells the two apart.
  if (platform !== "darwin") return undefined;
  try {
    // Events a driver posts to an app never pass through the hardware state.
    const sinceLast = koffi
      .load("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices")
      .func("double CGEventSourceSecondsSinceLastEventType(int32_t state, uint32_t type)");
    return () => sinceLast(HID_SYSTEM_STATE, KEY_DOWN) as number;
  } catch (error) {
    getLogger().warn("Live cannot tell their typing from the bot's", { error });
    return undefined;
  }
}
