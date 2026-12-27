import koffi from "koffi";

/** Keeps the computer from idle sleep; the screen may still turn off. */
export interface PowerHold {
  /** Takes the hold, or confirms it is still held. False when the system would not give it. */
  start(): boolean;
  stop(): void;
}

/** The parts of Electron's `powerSaveBlocker` this needs. */
interface Blocker {
  start(type: "prevent-app-suspension"): number;
  stop(id: number): unknown;
  isStarted(id: number): boolean;
}

export function createBlockerHold(blocker: Blocker): PowerHold {
  let held: number | undefined;
  return {
    start() {
      if (held === undefined || !blocker.isStarted(held))
        held = blocker.start("prevent-app-suspension");
      return blocker.isStarted(held);
    },
    stop() {
      if (held !== undefined) blocker.stop(held);
      held = undefined;
    },
  };
}

const SYSTEM_REQUIRED = 1;
const EXECUTION_REQUIRED = 3;
const SIMPLE_REASON = 1;

/**
 * Electron's blocker asks Windows only to keep the process running. On a Modern Standby computer
 * that does not keep the system itself awake with the screen off, so this asks for both. The
 * reason is what `powercfg /requests` shows.
 */
export function createWindowsHold(reason = "Lares: Always on"): PowerHold {
  let held: number | undefined;
  let release: (() => void) | undefined;
  return {
    start() {
      if (held !== undefined) return true;
      const kernel32 = koffi.load("kernel32.dll");
      // REASON_CONTEXT, with the rest of its union left empty.
      const context = koffi.struct({
        version: "uint32",
        flags: "uint32",
        reason: "str16",
        unused: koffi.array("uintptr_t", 2),
      });
      const create = kernel32.func("__stdcall", "PowerCreateRequest", "intptr_t", [
        koffi.pointer(context),
      ]);
      const set = kernel32.func("__stdcall", "PowerSetRequest", "bool", ["intptr_t", "int"]);
      const clear = kernel32.func("__stdcall", "PowerClearRequest", "bool", ["intptr_t", "int"]);
      const close = kernel32.func("__stdcall", "CloseHandle", "bool", ["intptr_t"]);
      const handle = Number(create({ version: 0, flags: SIMPLE_REASON, reason, unused: [0, 0] }));
      if (handle === -1 || handle === 0) return false;
      const types = [SYSTEM_REQUIRED, EXECUTION_REQUIRED].filter((type) => set(handle, type));
      release = () => {
        for (const type of types) clear(handle, type);
        close(handle);
      };
      if (!types.includes(SYSTEM_REQUIRED)) {
        release();
        return false;
      }
      held = handle;
      return true;
    },
    stop() {
      if (held !== undefined) release?.();
      held = undefined;
    },
  };
}
