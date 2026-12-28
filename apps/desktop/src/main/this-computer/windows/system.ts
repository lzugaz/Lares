import koffi from "koffi";

export interface RawWindow {
  handle: number;
  pid: number;
  title: string;
  className: string;
  visible: boolean;
  minimized: boolean;
  /** Kept out of sight by Windows itself, such as on another desktop. */
  cloaked: boolean;
  tool: boolean;
  appWindow: boolean;
  owned: boolean;
  topmost: boolean;
}

export type KeyInput =
  | { vk: number; up: boolean; extended?: boolean }
  | { unicode: number; up: boolean };

/** What this app asks Windows for. Each call returns at once. */
export interface WindowsSystem {
  /** Top-level windows, front to back. */
  windows(): RawWindow[];
  /** The path of a process's program. */
  program(pid: number): string | undefined;
  foreground(): number;
  rootOwner(handle: number): number;
  /** The dialog a window has open, or the window itself. */
  lastPopup(handle: number): number;
  shown(handle: number): boolean;
  minimized(handle: number): boolean;
  hung(handle: number): boolean;
  /** The window runs with rights this app lacks, so Windows drops whatever is sent to it. */
  refusesInput(handle: number): boolean;
  restore(handle: number): void;
  minimize(handle: number): void;
  close(handle: number): void;
  bringForward(handle: number, way: "plain" | "joined" | "after-input"): void;
  /** The virtual key that types a character on the person's keyboard layout. */
  keyFor(character: string): number | undefined;
  /** How many of the inputs Windows took. */
  send(inputs: readonly KeyInput[]): number;
  wheel(delta: number, horizontal: boolean): void;
  pointer(): { x: number; y: number };
  movePointer(x: number, y: number): void;
  bounds(handle: number): { x: number; y: number; width: number; height: number };
  /** The program that opens web addresses. */
  defaultBrowser(): string | undefined;
}

const GW_OWNER = 4;
const GA_ROOTOWNER = 3;
const GWL_EXSTYLE = -20;
const WS_EX_TOPMOST = 0x8;
const WS_EX_TRANSPARENT = 0x20;
const WS_EX_TOOLWINDOW = 0x80;
const WS_EX_APPWINDOW = 0x40000;
const SW_MINIMIZE = 6;
const SW_RESTORE = 9;
const WM_SYSCOMMAND = 0x112;
const SC_CLOSE = 0xf060;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const TOKEN_QUERY = 0x8;
const TOKEN_ELEVATION = 20;
const DWMWA_CLOAKED = 14;
const ASSOCF_IS_PROTOCOL = 0x1000;
const ASSOCSTR_EXECUTABLE = 2;
// The size of INPUT on 64-bit Windows, the only kind the app is built for.
const INPUT_BYTES = 40;
const INPUT_MOUSE = 0;
const INPUT_KEYBOARD = 1;
const KEYEVENTF_EXTENDEDKEY = 0x1;
const KEYEVENTF_KEYUP = 0x2;
const KEYEVENTF_UNICODE = 0x4;
const MOUSEEVENTF_MOVE = 0x1;
const MOUSEEVENTF_WHEEL = 0x800;
const MOUSEEVENTF_HWHEEL = 0x1000;

let loaded: WindowsSystem | undefined;

/** user32 and friends, bound the first time they are needed. */
export function windowsSystem(): WindowsSystem {
  loaded ??= bind();
  return loaded;
}

function bind(): WindowsSystem {
  const user32 = koffi.load("user32.dll");
  const kernel32 = koffi.load("kernel32.dll");
  const advapi32 = koffi.load("advapi32.dll");
  const dwmapi = koffi.load("dwmapi.dll");
  const shlwapi = koffi.load("shlwapi.dll");
  const win = (library: ReturnType<typeof koffi.load>, signature: string) =>
    library.func(signature.replace(" ", " __stdcall "));

  koffi.proto("bool __stdcall LaresEnumWindows(intptr_t handle, intptr_t data)");
  const EnumWindows = win(user32, "bool EnumWindows(LaresEnumWindows *each, intptr_t data)");
  const IsWindow = win(user32, "bool IsWindow(intptr_t h)");
  const IsWindowVisible = win(user32, "bool IsWindowVisible(intptr_t h)");
  const IsIconic = win(user32, "bool IsIconic(intptr_t h)");
  const IsHungAppWindow = win(user32, "bool IsHungAppWindow(intptr_t h)");
  const GetWindowTextW = win(user32, "int GetWindowTextW(intptr_t h, void *text, int max)");
  const GetClassNameW = win(user32, "int GetClassNameW(intptr_t h, void *text, int max)");
  const GetWindow = win(user32, "intptr_t GetWindow(intptr_t h, uint32_t which)");
  const GetAncestor = win(user32, "intptr_t GetAncestor(intptr_t h, uint32_t which)");
  const GetWindowLongPtrW = win(user32, "intptr_t GetWindowLongPtrW(intptr_t h, int index)");
  const GetWindowThreadProcessId = win(
    user32,
    "uint32_t GetWindowThreadProcessId(intptr_t h, void *pid)",
  );
  const GetForegroundWindow = win(user32, "intptr_t GetForegroundWindow()");
  const SetForegroundWindow = win(user32, "bool SetForegroundWindow(intptr_t h)");
  const BringWindowToTop = win(user32, "bool BringWindowToTop(intptr_t h)");
  const GetLastActivePopup = win(user32, "intptr_t GetLastActivePopup(intptr_t h)");
  const AttachThreadInput = win(
    user32,
    "bool AttachThreadInput(uint32_t from, uint32_t to, bool attach)",
  );
  const ShowWindowAsync = win(user32, "bool ShowWindowAsync(intptr_t h, int how)");
  const PostMessageW = win(
    user32,
    "bool PostMessageW(intptr_t h, uint32_t message, uintptr_t w, intptr_t l)",
  );
  const SendInput = win(user32, "uint32_t SendInput(uint32_t count, void *inputs, int size)");
  const VkKeyScanW = win(user32, "int16_t VkKeyScanW(uint16_t character)");
  const MapVirtualKeyW = win(user32, "uint32_t MapVirtualKeyW(uint32_t code, uint32_t kind)");
  const GetCursorPos = win(user32, "bool GetCursorPos(void *point)");
  const SetCursorPos = win(user32, "bool SetCursorPos(int x, int y)");
  const GetWindowRect = win(user32, "bool GetWindowRect(intptr_t h, void *rect)");
  const OpenProcess = win(
    kernel32,
    "intptr_t OpenProcess(uint32_t access, bool inherit, uint32_t pid)",
  );
  const CloseHandle = win(kernel32, "bool CloseHandle(intptr_t h)");
  const GetCurrentThreadId = win(kernel32, "uint32_t GetCurrentThreadId()");
  const QueryFullProcessImageNameW = win(
    kernel32,
    "bool QueryFullProcessImageNameW(intptr_t process, uint32_t flags, void *name, void *size)",
  );
  const OpenProcessToken = win(
    advapi32,
    "bool OpenProcessToken(intptr_t process, uint32_t access, void *token)",
  );
  const GetTokenInformation = win(
    advapi32,
    "bool GetTokenInformation(intptr_t token, int kind, void *out, uint32_t length, void *used)",
  );
  const DwmGetWindowAttribute = win(
    dwmapi,
    "long DwmGetWindowAttribute(intptr_t h, uint32_t attribute, void *out, uint32_t size)",
  );
  const AssocQueryStringW = win(
    shlwapi,
    "long AssocQueryStringW(uint32_t flags, int kind, str16 name, str16 extra, void *out, void *length)",
  );

  const text = (read: (buffer: Buffer, max: number) => number) => {
    const buffer = Buffer.alloc(1_024);
    const length = read(buffer, 512);
    return buffer.toString("utf16le", 0, Math.max(0, length) * 2);
  };

  function pidOf(handle: number) {
    const pid = Buffer.alloc(4);
    const thread = GetWindowThreadProcessId(handle, pid) as number;
    return { thread, pid: pid.readUInt32LE() };
  }

  function withProcess<T>(pid: number, read: (process: number) => T): T | undefined {
    const process = Number(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid));
    if (!process) return undefined;
    try {
      return read(process);
    } finally {
      CloseHandle(process);
    }
  }

  /** Undefined where this app may not even ask, which Windows does for a higher one. */
  function elevated(pid: number): boolean | undefined {
    return withProcess(pid, (process) => {
      const token = Buffer.alloc(8);
      if (!OpenProcessToken(process, TOKEN_QUERY, token)) return undefined;
      const handle = Number(token.readBigUInt64LE());
      try {
        const out = Buffer.alloc(4);
        const used = Buffer.alloc(4);
        return GetTokenInformation(handle, TOKEN_ELEVATION, out, 4, used)
          ? out.readUInt32LE() !== 0
          : undefined;
      } finally {
        CloseHandle(handle);
      }
    });
  }
  let selfElevated: boolean | undefined;

  function input(write: (buffer: Buffer) => void) {
    const buffer = Buffer.alloc(INPUT_BYTES);
    write(buffer);
    return buffer;
  }

  function mouse(flags: number, data = 0) {
    return input((buffer) => {
      buffer.writeUInt32LE(INPUT_MOUSE, 0);
      buffer.writeInt32LE(data, 16);
      buffer.writeUInt32LE(flags, 20);
    });
  }

  function keyboard(key: KeyInput) {
    return input((buffer) => {
      const up = key.up ? KEYEVENTF_KEYUP : 0;
      buffer.writeUInt32LE(INPUT_KEYBOARD, 0);
      if ("unicode" in key) {
        buffer.writeUInt16LE(key.unicode, 10);
        buffer.writeUInt32LE(KEYEVENTF_UNICODE | up, 12);
        return;
      }
      buffer.writeUInt16LE(key.vk, 8);
      buffer.writeUInt16LE((MapVirtualKeyW(key.vk, 0) as number) & 0xff, 10);
      buffer.writeUInt32LE((key.extended ? KEYEVENTF_EXTENDEDKEY : 0) | up, 12);
    });
  }

  const sendInputs = (inputs: Buffer[]) =>
    SendInput(inputs.length, Buffer.concat(inputs), INPUT_BYTES) as number;

  return {
    windows() {
      const found: RawWindow[] = [];
      EnumWindows((handle: number) => {
        // Most top-level windows are never shown, so nothing more is asked about those.
        if (!IsWindowVisible(handle)) return true;
        const title = text((buffer, max) => GetWindowTextW(handle, buffer, max) as number);
        if (!title) return true;
        const style = Number(GetWindowLongPtrW(handle, GWL_EXSTYLE));
        // A click passes through it, so it is a frame or a mark, never a window to work in.
        if (style & WS_EX_TRANSPARENT) return true;
        const cloaked = Buffer.alloc(4);
        DwmGetWindowAttribute(handle, DWMWA_CLOAKED, cloaked, 4);
        found.push({
          handle: Number(handle),
          pid: pidOf(handle).pid,
          title,
          className: text((buffer, max) => GetClassNameW(handle, buffer, max) as number),
          visible: true,
          minimized: Boolean(IsIconic(handle)),
          cloaked: cloaked.readUInt32LE() !== 0,
          tool: (style & WS_EX_TOOLWINDOW) !== 0,
          appWindow: (style & WS_EX_APPWINDOW) !== 0,
          owned: Number(GetWindow(handle, GW_OWNER)) !== 0,
          topmost: (style & WS_EX_TOPMOST) !== 0,
        });
        return true;
      }, 0);
      return found;
    },
    program: (pid) =>
      withProcess(pid, (process) => {
        const name = Buffer.alloc(2_048);
        const size = Buffer.alloc(4);
        size.writeUInt32LE(1_024);
        return QueryFullProcessImageNameW(process, 0, name, size)
          ? name.toString("utf16le", 0, size.readUInt32LE() * 2)
          : undefined;
      }),
    foreground: () => Number(GetForegroundWindow()),
    rootOwner: (handle) => (handle ? Number(GetAncestor(handle, GA_ROOTOWNER)) : 0),
    lastPopup(handle) {
      const popup = Number(GetLastActivePopup(handle));
      return popup && IsWindowVisible(popup) ? popup : handle;
    },
    shown: (handle) => Boolean(IsWindow(handle) && IsWindowVisible(handle)),
    minimized: (handle) => Boolean(IsIconic(handle)),
    hung: (handle) => Boolean(IsHungAppWindow(handle)),
    refusesInput(handle) {
      selfElevated ??= elevated(process.pid) ?? false;
      return !selfElevated && (elevated(pidOf(handle).pid) ?? true);
    },
    restore: (handle) => void ShowWindowAsync(handle, SW_RESTORE),
    minimize: (handle) => void ShowWindowAsync(handle, SW_MINIMIZE),
    close: (handle) => void PostMessageW(handle, WM_SYSCOMMAND, SC_CLOSE, 0),
    bringForward(handle, way) {
      // A pointer move by nothing makes this the last app to have sent input.
      if (way === "after-input") sendInputs([mouse(MOUSEEVENTF_MOVE)]);
      const other = way === "joined" ? pidOf(Number(GetForegroundWindow())).thread : 0;
      const mine = GetCurrentThreadId() as number;
      const joined = other !== 0 && other !== mine && Boolean(AttachThreadInput(mine, other, true));
      try {
        BringWindowToTop(handle);
        SetForegroundWindow(handle);
      } finally {
        if (joined) AttachThreadInput(mine, other, false);
      }
    },
    keyFor(character) {
      const scan = VkKeyScanW(character.charCodeAt(0)) as number;
      return scan === -1 ? undefined : scan & 0xff;
    },
    send: (inputs) => sendInputs(inputs.map(keyboard)),
    wheel: (delta, horizontal) =>
      void sendInputs([mouse(horizontal ? MOUSEEVENTF_HWHEEL : MOUSEEVENTF_WHEEL, delta)]),
    pointer() {
      const point = Buffer.alloc(8);
      GetCursorPos(point);
      return { x: point.readInt32LE(0), y: point.readInt32LE(4) };
    },
    movePointer: (x, y) => void SetCursorPos(x, y),
    bounds(handle) {
      const rect = Buffer.alloc(16);
      GetWindowRect(handle, rect);
      const [left, top, right, bottom] = [0, 4, 8, 12].map((at) => rect.readInt32LE(at));
      return { x: left!, y: top!, width: right! - left!, height: bottom! - top! };
    },
    defaultBrowser() {
      const out = Buffer.alloc(2_048);
      const length = Buffer.alloc(4);
      length.writeUInt32LE(1_024);
      const failed = AssocQueryStringW(
        ASSOCF_IS_PROTOCOL,
        ASSOCSTR_EXECUTABLE,
        "https",
        "open",
        out,
        length,
      ) as number;
      // The length counts the closing zero.
      return failed ? undefined : out.toString("utf16le", 0, (length.readUInt32LE() - 1) * 2);
    },
  };
}
