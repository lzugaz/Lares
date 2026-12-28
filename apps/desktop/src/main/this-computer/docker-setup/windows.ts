import { statfs } from "node:fs/promises";
import path from "node:path";
import type { RunDocker } from "../docker-cli.js";

/** What setup asks of Windows. */
export interface DockerHost {
  /** Free bytes on the fullest drive the download or the install touches; null when unknown. */
  freeBytes: (directory: string) => Promise<number | null>;
  /** True while any copy of Docker's installer runs, ours or one the person started. */
  installerRunning: () => Promise<boolean>;
  /** True only when Windows says the processor's virtualization is switched off. */
  virtualizationOff: () => Promise<boolean>;
  /** True when a WSL new enough for Docker Desktop answers. */
  wslReady: () => Promise<boolean>;
  /** Checks the installer's signature and runs it, reporting `runInstallerResult`'s lines. */
  runInstaller: (options: {
    file: string;
    args: string;
    elevate: boolean;
    signal: AbortSignal;
    onLine: (line: string) => void;
  }) => Promise<{ code: number; stdout: string }>;
}

/** Docker's name in both its certificate's common name and organization. */
export const DOCKER_PUBLISHER = "Docker Inc";
export const INSTALLER_NAME = "Docker Desktop Installer.exe";

const QUERY_TIMEOUT_MS = 30_000;
/** A slow disk can take long, and killing an installer midway would be worse than waiting. */
const INSTALL_TIMEOUT_MS = 2 * 60 * 60_000;

/**
 * Verifies and starts the installer while holding it open against writes, so the file that runs is
 * the file that was checked. It never adds `--accept-license`, and elevation is Windows' own
 * prompt. Values arrive in the environment and the script has no double quotes, so nothing in a
 * path is ever read as code.
 */
export const INSTALLER_SCRIPT = `
$ErrorActionPreference = 'Stop'
$file = $env:LARES_INSTALLER
$lock = [IO.File]::Open($file, 'Open', 'Read', 'Read')
$signature = Get-AuthenticodeSignature -LiteralPath $file
$certificate = $signature.SignerCertificate
$trusted = ($signature.Status -eq 'Valid') -and ($null -ne $certificate)
if ($trusted) {
  $organization = '(^|, )O=' + [regex]::Escape($env:LARES_PUBLISHER) + '(,|$)'
  $trusted = ($certificate.GetNameInfo('SimpleName', $false) -ceq $env:LARES_PUBLISHER) -and
    ($certificate.Subject -cmatch $organization)
}
if (-not $trusted) { 'untrusted'; exit }
'trusted'
if ($env:LARES_VERIFY_ONLY -eq '1') { exit }
$start = New-Object Diagnostics.ProcessStartInfo
$start.FileName = $file
$start.Arguments = $env:LARES_INSTALLER_ARGS
$start.WorkingDirectory = Split-Path -Parent $file
$start.UseShellExecute = $true
if ($env:LARES_ELEVATE -eq '1') { $start.Verb = 'runas' }
try { $process = [Diagnostics.Process]::Start($start) } catch {
  $cause = $_.Exception
  while ($cause.InnerException) { $cause = $cause.InnerException }
  if ($cause.NativeErrorCode -eq 1223) { 'declined' } else { 'blocked' }
  exit
}
'started'
$process.WaitForExit()
'exit ' + $process.ExitCode
`;

const VIRTUALIZATION_SCRIPT = `
if ((Get-CimInstance Win32_ComputerSystem).HypervisorPresent) { 'on'; exit }
if (@(Get-CimInstance Win32_Processor)[0].VirtualizationFirmwareEnabled) { 'on' } else { 'off' }
`;

/** PowerShell 7's module path breaks Windows PowerShell's own modules, so it is left out. */
export function powershellEnv(
  env: NodeJS.ProcessEnv,
  extra: Record<string, string> = {},
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && name.toLowerCase() !== "psmodulepath") result[name] = value;
  }
  return { ...result, ...extra };
}

export function windowsDockerHost(env: NodeJS.ProcessEnv, run: RunDocker): DockerHost {
  const system32 = path.win32.join(env.SystemRoot ?? "C:\\Windows", "System32");
  const powershell = path.win32.join(system32, "WindowsPowerShell", "v1.0", "powershell.exe");
  const shell = (script: string) => ["-NoProfile", "-NonInteractive", "-Command", script];
  const query = (binary: string, args: string[]) =>
    run(binary, args, { cwd: system32, env: powershellEnv(env), timeoutMs: QUERY_TIMEOUT_MS });
  return {
    freeBytes: async (directory) => {
      const drives = [directory, `${env.SystemDrive ?? "C:"}\\`];
      const free = await Promise.all(
        drives.map((drive) =>
          statfs(drive).then(
            (stats) => stats.bavail * stats.bsize,
            () => null,
          ),
        ),
      );
      const known = free.filter((bytes) => bytes !== null);
      return known.length === 0 ? null : Math.min(...known);
    },
    installerRunning: async () => {
      const list = await query(path.win32.join(system32, "tasklist.exe"), [
        "/FI",
        `IMAGENAME eq ${INSTALLER_NAME}`,
        "/FO",
        "CSV",
        "/NH",
      ]);
      return list.stdout.includes(`"${INSTALLER_NAME}"`);
    },
    virtualizationOff: async () =>
      (await query(powershell, shell(VIRTUALIZATION_SCRIPT))).stdout.trim() === "off",
    wslReady: async () =>
      // The WSL built into older Windows does not know `--version`, and Docker needs newer.
      (await query(path.win32.join(system32, "wsl.exe"), ["--version"])).code === 0,
    runInstaller: ({ file, args, elevate, signal, onLine }) =>
      run(powershell, shell(INSTALLER_SCRIPT), {
        cwd: path.win32.dirname(file),
        env: powershellEnv(env, {
          LARES_INSTALLER: file,
          LARES_INSTALLER_ARGS: args,
          LARES_PUBLISHER: DOCKER_PUBLISHER,
          LARES_ELEVATE: elevate ? "1" : "0",
        }),
        timeoutMs: INSTALL_TIMEOUT_MS,
        signal,
        onLine,
      }),
  };
}
