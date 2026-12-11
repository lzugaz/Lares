import { describe, expect, it } from "vitest";
import type { CommandRunner, FileReader } from "./detect.js";
import { detectHardware, parseNvidiaSmi, parseWindowsRegistryGpus } from "./detect.js";
import { GIB } from "./types.js";

const noCommands: CommandRunner = async () => undefined;
const noFiles: FileReader = { readText: async () => undefined, list: async () => [] };

function fakeFiles(entries: Record<string, string>): FileReader {
  return {
    readText: async (path) => entries[path],
    list: async (dir) => [
      ...new Set(
        Object.keys(entries)
          .filter((path) => path.startsWith(`${dir}/`))
          .map((path) => path.slice(dir.length + 1).split("/")[0]!),
      ),
    ],
  };
}

describe("parseNvidiaSmi", () => {
  it("reads every GPU line, including names with commas", () => {
    expect(
      parseNvidiaSmi("NVIDIA GeForce RTX 4090, 24564\nNVIDIA RTX A6000, Ada, 49140\n\n"),
    ).toMatchObject([
      { vendor: "nvidia", name: "NVIDIA GeForce RTX 4090", vramBytes: 24564 * 1024 ** 2 },
      { vendor: "nvidia", name: "NVIDIA RTX A6000, Ada", vramBytes: 49140 * 1024 ** 2 },
    ]);
  });

  it("ignores errors and unparseable output", () => {
    expect(parseNvidiaSmi(undefined)).toEqual([]);
    expect(parseNvidiaSmi("NVIDIA-SMI has failed because it couldn't communicate")).toEqual([]);
    expect(parseNvidiaSmi("GPU, [N/A]")).toEqual([]);
  });
});

describe("parseWindowsRegistryGpus", () => {
  it("reads 64-bit memory sizes and skips integrated graphics and duplicates", () => {
    const json = JSON.stringify([
      { DriverDesc: "AMD Radeon RX 7900 XTX", Memory: 25753026560 },
      { DriverDesc: "AMD Radeon RX 7900 XTX", Memory: 25753026560 },
      { DriverDesc: "Intel(R) UHD Graphics 770", Memory: 134217728 },
      { DriverDesc: "Intel(R) Arc(TM) A770 Graphics", Memory: 17079205888 },
    ]);
    expect(parseWindowsRegistryGpus(json)).toMatchObject([
      { vendor: "amd", name: "AMD Radeon RX 7900 XTX", accelerated: true },
      { vendor: "intel", name: "Intel(R) Arc(TM) A770 Graphics", accelerated: false },
    ]);
  });

  it("accepts the single object PowerShell prints for one adapter", () => {
    expect(
      parseWindowsRegistryGpus(
        JSON.stringify({ DriverDesc: "NVIDIA GeForce RTX 3060", Memory: 12884901888 }),
      ),
    ).toHaveLength(1);
    expect(parseWindowsRegistryGpus("not json")).toEqual([]);
  });
});

describe("detectHardware", () => {
  it("treats Apple Silicon as a GPU with a share of unified memory", async () => {
    const small = await detectHardware({
      platform: "darwin",
      arch: "arm64",
      cpuModel: "Apple M2",
      totalRamBytes: 16 * GIB,
      run: noCommands,
      files: noFiles,
    });
    expect(small.gpus).toMatchObject([{ vendor: "apple", name: "Apple M2", unifiedMemory: true }]);
    expect(small.gpus[0]!.vramBytes).toBe(Math.floor(16 * GIB * 0.66));

    const large = await detectHardware({
      platform: "darwin",
      arch: "arm64",
      cpuModel: "Apple M3 Max",
      totalRamBytes: 64 * GIB,
      run: noCommands,
      files: noFiles,
    });
    expect(large.gpus[0]!.vramBytes).toBe(48 * GIB);
  });

  it("finds discrete AMD GPUs on Linux and skips APUs", async () => {
    const hardware = await detectHardware({
      platform: "linux",
      arch: "x64",
      totalRamBytes: 32 * GIB,
      run: noCommands,
      files: fakeFiles({
        "/sys/class/drm/card0/device/vendor": "0x1002\n",
        "/sys/class/drm/card0/device/mem_info_vram_total": `${512 * 1024 ** 2}\n`,
        "/sys/class/drm/card1/device/vendor": "0x1002\n",
        "/sys/class/drm/card1/device/mem_info_vram_total": `${16 * GIB}\n`,
        "/sys/class/drm/card1-DP-1/status": "connected",
      }),
    });
    expect(hardware.gpus).toMatchObject([
      { vendor: "amd", name: "AMD Radeon GPU", vramBytes: 16 * GIB, accelerated: true },
    ]);
  });

  it("does not count Windows registry entries for GPUs nvidia-smi already found", async () => {
    const run: CommandRunner = async (command) =>
      command === "nvidia-smi"
        ? "NVIDIA GeForce RTX 4070, 12282"
        : JSON.stringify({ DriverDesc: "NVIDIA GeForce RTX 4070", Memory: 12878610432 });
    const hardware = await detectHardware({
      platform: "win32",
      arch: "x64",
      totalRamBytes: 32 * GIB,
      run,
      files: noFiles,
    });
    expect(hardware.gpus).toHaveLength(1);
  });

  it("notes when no supported GPU is present", async () => {
    const hardware = await detectHardware({
      platform: "linux",
      arch: "x64",
      totalRamBytes: 8 * GIB,
      run: noCommands,
      files: noFiles,
    });
    expect(hardware.gpus).toEqual([]);
    expect(hardware.notes.at(-1)).toMatch(/CPU/);
  });
});
