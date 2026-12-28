/**
 * Reads the Start menu's list of apps from the shell, the list Explorer shows. It runs on its own
 * thread, since the shell can take a while to build it, and starts no other program.
 */
import { parentPort } from "node:worker_threads";
import koffi from "koffi";

type Pointer = bigint;

const ole32 = koffi.load("ole32.dll");
const shell32 = koffi.load("shell32.dll");
const CoInitializeEx = ole32.func("long __stdcall CoInitializeEx(void *reserved, uint32_t model)");
const CoTaskMemFree = ole32.func("void __stdcall CoTaskMemFree(void *memory)");
const SHCreateItemFromParsingName = shell32.func(
  "long __stdcall SHCreateItemFromParsingName(str16 path, void *context, void *iid, _Out_ void **item)",
);

const QueryInterface = koffi.proto(
  "long __stdcall LaresQueryInterface(void *self, void *iid, _Out_ void **out)",
);
const Release = koffi.proto("uint32_t __stdcall LaresRelease(void *self)");
const BindToHandler = koffi.proto(
  "long __stdcall LaresBindToHandler(void *self, void *context, void *handler, void *iid, _Out_ void **out)",
);
const GetDisplayName = koffi.proto(
  "long __stdcall LaresGetDisplayName(void *self, int32_t form, _Out_ void **name)",
);
const Next = koffi.proto(
  "long __stdcall LaresNext(void *self, uint32_t count, _Out_ void **items, _Out_ uint32_t *got)",
);
const GetString = koffi.proto(
  "long __stdcall LaresGetString(void *self, void *key, _Out_ void **value)",
);

const COINIT_APARTMENTTHREADED = 0x2;
const SIGDN_NORMALDISPLAY = 0;
const SIGDN_PARENTRELATIVEPARSING = 0x8001_8001 | 0;

function guid(value: string) {
  const [a, b, c, d, e] = value.split("-") as [string, string, string, string, string];
  const out = Buffer.alloc(16);
  out.writeUInt32LE(Number.parseInt(a, 16), 0);
  out.writeUInt16LE(Number.parseInt(b, 16), 4);
  out.writeUInt16LE(Number.parseInt(c, 16), 6);
  Buffer.from(d + e, "hex").copy(out, 8);
  return out;
}

const IID_IShellItem = guid("43826d1e-e718-42ee-bc55-a1e261c37bfe");
const IID_IShellItem2 = guid("7e9fb0d3-919f-4307-ab2e-9b1860310c93");
const IID_IEnumShellItems = guid("70629033-e363-4a28-a567-0db78006e6d7");
const BHID_EnumItems = guid("94f60519-2850-4924-aa5a-d15e84868039");
/** PKEY_Link_TargetParsingPath: what a shortcut starts. */
const TARGET = Buffer.concat([
  guid("b9b4b3fc-2b51-4a42-b5d8-324146afcf25"),
  Buffer.from([2, 0, 0, 0]),
]);

/** A method of a COM object, by its place in the object's table. */
function call(
  object: Pointer,
  index: number,
  type: ReturnType<typeof koffi.proto>,
  ...args: unknown[]
): number {
  const table = koffi.decode(object, "void *") as Pointer;
  const method = koffi.decode(table, index * 8, "void *") as Pointer;
  return koffi.call(method, type, object, ...args) as number;
}

/** A string the shell allocated, or "" when it has none. */
function taken(read: (out: [Pointer | null]) => number): string {
  const out: [Pointer | null] = [null];
  if (read(out) !== 0 || !out[0]) return "";
  try {
    return koffi.decode(out[0], "char16_t", -1) as string;
  } finally {
    CoTaskMemFree(out[0]);
  }
}

function read(): [string, string, string][] {
  CoInitializeEx(null, COINIT_APARTMENTTHREADED);
  const folder: [Pointer | null] = [null];
  if (SHCreateItemFromParsingName("shell:AppsFolder", null, IID_IShellItem, folder) !== 0)
    throw new Error("no apps folder");
  const items: [Pointer | null] = [null];
  if (call(folder[0]!, 3, BindToHandler, null, BHID_EnumItems, IID_IEnumShellItems, items) !== 0)
    throw new Error("no apps");
  const apps: [string, string, string][] = [];
  for (;;) {
    const next: [Pointer | null] = [null];
    const got: [number] = [0];
    if (call(items[0]!, 3, Next, 1, next, got) !== 0 || !got[0]) break;
    const item = next[0]!;
    const name = (form: number) => taken((out) => call(item, 5, GetDisplayName, form, out));
    const detailed: [Pointer | null] = [null];
    let target = "";
    if (call(item, 0, QueryInterface, IID_IShellItem2, detailed) === 0) {
      target = taken((out) => call(detailed[0]!, 17, GetString, TARGET, out));
      call(detailed[0]!, 2, Release);
    }
    apps.push([name(SIGDN_NORMALDISPLAY), name(SIGDN_PARENTRELATIVEPARSING), target]);
    call(item, 2, Release);
  }
  call(items[0]!, 2, Release);
  call(folder[0]!, 2, Release);
  return apps;
}

parentPort?.postMessage(read());
