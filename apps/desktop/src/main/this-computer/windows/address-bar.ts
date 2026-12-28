/**
 * Whether the keyboard is in a browser's address box, asked of Windows' accessibility tree, so an
 * address is never typed into a page, where Return could send something.
 */
import koffi from "koffi";

type Pointer = bigint;

/** Chromium's address box by its class, Firefox's by its id. */
const CHROMIUM_CLASS = "OmniboxViewViews";
const FIREFOX_ID = "urlbar-input";
const CLSCTX_INPROC_SERVER = 1;
const FOCUSED_ELEMENT = 8;
const AUTOMATION_ID = 29;
const CLASS_NAME = 30;
const RELEASE = 2;

function guid(value: string) {
  const [a, b, c, d, e] = value.split("-") as [string, string, string, string, string];
  const out = Buffer.alloc(16);
  out.writeUInt32LE(Number.parseInt(a, 16), 0);
  out.writeUInt16LE(Number.parseInt(b, 16), 4);
  out.writeUInt16LE(Number.parseInt(c, 16), 6);
  Buffer.from(d + e, "hex").copy(out, 8);
  return out;
}

function load() {
  const ole32 = koffi.load("ole32.dll");
  const oleaut32 = koffi.load("oleaut32.dll");
  ole32.func("long __stdcall CoInitializeEx(void *reserved, uint32_t model)")(null, 0x2);
  const create = ole32.func(
    "long __stdcall CoCreateInstance(void *clsid, void *outer, uint32_t context, void *iid, _Out_ void **out)",
  );
  const out: [Pointer | null] = [null];
  const failed = create(
    guid("ff48dba4-60ef-4201-aa87-54103eef594e"),
    null,
    CLSCTX_INPROC_SERVER,
    guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee"),
    out,
  );
  if (failed !== 0 || !out[0]) return undefined;
  return {
    automation: out[0],
    free: oleaut32.func("void __stdcall SysFreeString(void *text)"),
    give: koffi.proto("long __stdcall LaresGive(void *self, _Out_ void **out)"),
    drop: koffi.proto("uint32_t __stdcall LaresDrop(void *self)"),
  };
}

let loaded: ReturnType<typeof load> | null = null;

export function focusIsAddressBar(): boolean {
  loaded ??= load() ?? null;
  if (!loaded) return false;
  const { automation, free, give, drop } = loaded;
  const call = (
    object: Pointer,
    index: number,
    type: ReturnType<typeof koffi.proto>,
    ...args: unknown[]
  ) => {
    const table = koffi.decode(object, "void *") as Pointer;
    const method = koffi.decode(table, index * 8, "void *") as Pointer;
    return koffi.call(method, type, object, ...args) as number;
  };
  const found: [Pointer | null] = [null];
  if (call(automation, FOCUSED_ELEMENT, give, found) !== 0 || !found[0]) return false;
  const element = found[0];
  const text = (index: number) => {
    const value: [Pointer | null] = [null];
    if (call(element, index, give, value) !== 0 || !value[0]) return "";
    try {
      return koffi.decode(value[0], "char16_t", -1) as string;
    } finally {
      free(value[0]);
    }
  };
  try {
    return text(CLASS_NAME) === CHROMIUM_CLASS || text(AUTOMATION_ID) === FIREFOX_ID;
  } finally {
    call(element, RELEASE, drop);
  }
}
