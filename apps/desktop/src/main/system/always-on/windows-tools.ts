import { execFile } from "node:child_process";
import path from "node:path";

type WindowsTool = "powercfg" | "reg" | "powershell";

/** Runs one of Windows' own tools by its full path, without a shell; rejects on a failed exit. */
export type RunTool = (tool: WindowsTool, args: string[]) => Promise<string>;

const FILES: Record<WindowsTool, string> = {
  powercfg: "powercfg.exe",
  reg: "reg.exe",
  powershell: "WindowsPowerShell\\v1.0\\powershell.exe",
};

export const runWindowsTool: RunTool = (tool, args) => {
  const system32 = path.win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  return new Promise((resolve, reject) => {
    execFile(
      path.win32.join(system32, FILES[tool]),
      args,
      // Not from inside the app's folder, which an update has to replace.
      { cwd: system32, windowsHide: true, timeout: 30_000 },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
};
