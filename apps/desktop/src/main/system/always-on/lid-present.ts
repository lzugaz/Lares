import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import type { RunTool } from "./windows-tools.js";

/** SMBIOS chassis types that open and close: portables, laptops, notebooks, convertibles. */
const PORTABLE = [8, 9, 10, 11, 14, 30, 31, 32];
/** "Other" and "unknown", where a battery is the better clue. */
const UNTYPED = [1, 2];

async function windowsLid(run: RunTool) {
  const output = await run("powershell", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    "@((Get-CimInstance Win32_SystemEnclosure).ChassisTypes) -join ','; @(Get-CimInstance Win32_Battery).Count",
  ]);
  const [types = "", batteries = "0"] = output.trim().split(/\r?\n/);
  const chassis = types.split(",").map(Number);
  return (
    chassis.some((type) => PORTABLE.includes(type)) ||
    (chassis.every((type) => UNTYPED.includes(type)) && Number(batteries) > 0)
  );
}

/** Whether there is a lid to close. A computer that cannot be asked is taken to have one. */
export async function hasLid(platform: NodeJS.Platform, run: RunTool): Promise<boolean> {
  // Test hook: CI's Windows machine is a virtual desktop.
  if (process.env.LARES_ASSUME_LID === "1") return true;
  try {
    if (platform === "win32") return await windowsLid(run);
    if (platform === "darwin") {
      return await new Promise((resolve, reject) => {
        execFile(
          "/usr/sbin/ioreg",
          ["-r", "-k", "AppleClamshellState", "-d", "1"],
          { timeout: 30_000 },
          (error, stdout) => (error ? reject(error) : resolve(stdout.trim() !== "")),
        );
      });
    }
    return (await readdir("/proc/acpi/button/lid")).length > 0;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ENOENT";
  }
}
