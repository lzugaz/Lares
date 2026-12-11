import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import os from "node:os";
import type { Gpu, GpuVendor, Hardware } from "./types.js";
import { GIB } from "./types.js";

/** Runs a command and returns stdout, or undefined when it is missing or fails. */
export type CommandRunner = (command: string, args: string[]) => Promise<string | undefined>;
export type FileReader = {
  readText(path: string): Promise<string | undefined>;
  list(path: string): Promise<string[]>;
};

interface DetectOptions {
  run?: CommandRunner;
  files?: FileReader;
  platform?: NodeJS.Platform;
  arch?: string;
  cpuModel?: string;
  cpuCores?: number;
  totalRamBytes?: number;
}

/** GPUs with less memory than this are integrated graphics carving out system RAM. */
const MIN_DISCRETE_VRAM = 2 * GIB;

const defaultRunner: CommandRunner = (command, args) =>
  new Promise((resolve) => {
    execFile(command, args, { timeout: 8000, windowsHide: true }, (error, stdout) => {
      resolve(error ? undefined : stdout);
    });
  });

const defaultFiles: FileReader = {
  readText: (path) => readFile(path, "utf8").catch(() => undefined),
  list: (path) => readdir(path).catch(() => []),
};

export async function detectHardware(options: DetectOptions = {}): Promise<Hardware> {
  const run = options.run ?? defaultRunner;
  const files = options.files ?? defaultFiles;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const cpus = os.cpus();
  const cpuModel = options.cpuModel ?? cpus[0]?.model.trim() ?? "Unknown CPU";
  const cpuCores = options.cpuCores ?? (cpus.length || 1);
  const totalRamBytes = options.totalRamBytes ?? os.totalmem();
  const notes: string[] = [];
  const gpus: Gpu[] = [];

  if (platform === "darwin" && arch === "arm64") {
    gpus.push(appleSiliconGpu(cpuModel, totalRamBytes));
    notes.push("Apple Silicon: the GPU uses unified memory.");
  } else {
    const nvidia = parseNvidiaSmi(
      await run("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]),
    );
    if (nvidia.length > 0) notes.push("NVIDIA GPUs found with nvidia-smi.");
    gpus.push(...nvidia);

    if (platform === "linux") {
      const amd = await detectLinuxAmd(files);
      if (amd.length > 0) notes.push("AMD GPUs found in /sys/class/drm.");
      gpus.push(...amd);
    } else if (platform === "win32") {
      const others = parseWindowsRegistryGpus(
        await run("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          WINDOWS_GPU_QUERY,
        ]),
      ).filter((gpu) => !(nvidia.length > 0 && gpu.vendor === "nvidia"));
      if (others.length > 0) notes.push("GPUs found in the Windows display adapter registry.");
      gpus.push(...others);
    }
  }

  if (!gpus.some((gpu) => gpu.accelerated)) {
    notes.push("No supported GPU found: models will run on the CPU.");
  }

  return { platform, arch, cpuModel, cpuCores, totalRamBytes, gpus, notes };
}

/**
 * macOS lets the GPU wire about two thirds of unified memory on smaller machines and three
 * quarters on larger ones (Metal's recommendedMaxWorkingSetSize).
 */
export function appleSiliconGpu(cpuModel: string, totalRamBytes: number): Gpu {
  const share = totalRamBytes > 36 * GIB ? 0.75 : 0.66;
  return {
    vendor: "apple",
    name: cpuModel.startsWith("Apple") ? cpuModel : "Apple Silicon",
    vramBytes: Math.floor(totalRamBytes * share),
    unifiedMemory: true,
    accelerated: true,
  };
}

export function parseNvidiaSmi(stdout: string | undefined): Gpu[] {
  if (!stdout) return [];
  const gpus: Gpu[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const comma = line.lastIndexOf(",");
    if (comma < 0) continue;
    const name = line.slice(0, comma).trim();
    const mib = Number(line.slice(comma + 1).trim());
    if (!name || !Number.isFinite(mib) || mib <= 0) continue;
    gpus.push({
      vendor: "nvidia",
      name,
      vramBytes: mib * 1024 ** 2,
      unifiedMemory: false,
      accelerated: true,
    });
  }
  return gpus;
}

async function detectLinuxAmd(files: FileReader): Promise<Gpu[]> {
  const root = "/sys/class/drm";
  const cards = (await files.list(root)).filter((entry) => /^card\d+$/.test(entry)).sort();
  const gpus: Gpu[] = [];
  for (const card of cards) {
    const device = `${root}/${card}/device`;
    const vendor = (await files.readText(`${device}/vendor`))?.trim();
    if (vendor !== "0x1002") continue;
    const vram = Number((await files.readText(`${device}/mem_info_vram_total`))?.trim());
    if (!Number.isFinite(vram) || vram < MIN_DISCRETE_VRAM) continue;
    const name = (await files.readText(`${device}/product_name`))?.trim() || "AMD Radeon GPU";
    gpus.push({ vendor: "amd", name, vramBytes: vram, unifiedMemory: false, accelerated: true });
  }
  return gpus;
}

/**
 * Win32_VideoController.AdapterRAM stops at 4 GB, so read each adapter's
 * HardwareInformation.qwMemorySize from the display class registry key instead.
 */
const WINDOWS_GPU_QUERY =
  "Get-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue | " +
  "Select-Object DriverDesc,@{n='Memory';e={$_.'HardwareInformation.qwMemorySize'}} | ConvertTo-Json -Compress";

export function parseWindowsRegistryGpus(stdout: string | undefined): Gpu[] {
  if (!stdout?.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return [];
  }
  const entries = Array.isArray(parsed) ? parsed : [parsed];
  const gpus: Gpu[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const { DriverDesc, Memory } = entry as { DriverDesc?: unknown; Memory?: unknown };
    const name = typeof DriverDesc === "string" ? DriverDesc.trim() : "";
    const bytes = Number(Memory);
    if (!name || !Number.isFinite(bytes) || bytes < MIN_DISCRETE_VRAM) continue;
    const key = `${name}:${bytes}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const vendor = vendorFromName(name);
    gpus.push({
      vendor,
      name,
      vramBytes: bytes,
      unifiedMemory: false,
      accelerated: vendor === "nvidia" || vendor === "amd",
    });
  }
  return gpus;
}

function vendorFromName(name: string): GpuVendor {
  const lower = name.toLowerCase();
  if (/nvidia|geforce|quadro|tesla|rtx/.test(lower)) return "nvidia";
  if (/amd|radeon|ati /.test(lower)) return "amd";
  if (/intel|arc /.test(lower)) return "intel";
  return "unknown";
}
