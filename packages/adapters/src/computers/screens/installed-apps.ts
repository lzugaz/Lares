import { execFile, spawn } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { bestEffort } from "@lares/logging";
import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { HostScreenError } from "./host-screen.js";

/**
 * Finds and opens apps by the name they are installed under. A name is only ever looked up in
 * this list: it is never a path, an address or part of a command, and every launch is an
 * argument array built from what the system itself reported.
 *
 * Adapted from an Apache-2.0-licensed launcher; see NOTICE.
 */
export interface InstalledApp {
  name: string;
  /** Lower-case names its windows and processes carry: "chrome" for Google Chrome on Windows. */
  programs: string[];
  /** Starts it, or brings it forward where the system does that for an app already open. */
  launch: readonly [file: string, ...args: string[]];
  /** Opens a page in it; absent when it cannot be given one. */
  openPage?: readonly [file: string, ...args: string[]];
}

export interface InstalledApps {
  /** `again` reads the list anew, for a name the remembered one lacks. */
  list(again?: boolean): Promise<InstalledApp[]>;
  start(command: readonly [file: string, ...args: string[]], page?: string): Promise<void>;
}

const FRESH_MS = 60_000;
/** A list this new is not read again even for a missing name. */
const JUST_READ_MS = 5_000;

/** What people call an app whose installed name is longer. The full name must be installed too. */
const SAID_AS: Record<string, string[]> = {
  chrome: ["Google Chrome"],
  edge: ["Microsoft Edge"],
  brave: ["Brave", "Brave Browser"],
  word: ["Microsoft Word", "Word"],
  excel: ["Microsoft Excel", "Excel"],
  powerpoint: ["Microsoft PowerPoint", "PowerPoint"],
  outlook: ["Microsoft Outlook", "Outlook", "Outlook (classic)"],
  teams: ["Microsoft Teams"],
  "vs code": ["Visual Studio Code"],
  vscode: ["Visual Studio Code"],
  "file explorer": ["File Explorer"],
  explorer: ["File Explorer"],
  settings: ["Settings", "System Settings", "System Preferences"],
};

/** The one installed app a name means. Two apps of the same name match nothing. */
export function findInstalledApp(
  apps: readonly InstalledApp[],
  name: string,
): InstalledApp | undefined {
  const wanted = name.trim().toLowerCase();
  for (const candidate of [wanted, ...(SAID_AS[wanted] ?? []).map((said) => said.toLowerCase())]) {
    const matches = apps.filter((app) => app.name.toLowerCase() === candidate);
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) return undefined;
  }
  return undefined;
}

/** Keeps the last list ready, so opening an app never waits for the disk or a slow lookup. */
function remembered(read: () => Promise<InstalledApp[]>) {
  let known: InstalledApp[] | undefined;
  let readAt = 0;
  let reading: Promise<InstalledApp[]> | undefined;
  return async (again = false) => {
    if (known && Date.now() - readAt < (again ? JUST_READ_MS : FRESH_MS)) return known;
    reading ??= read()
      .then((apps) => {
        readAt = Date.now();
        known = apps;
        return apps;
      })
      .finally(() => {
        reading = undefined;
      });
    if (!known || again) return reading;
    // An older list answers now while the new one is read.
    void bestEffort("refresh the installed apps", reading);
    return known;
  };
}

type Launch = (file: string, args: string[]) => Promise<void>;

/** Starts a program without a shell and does not wait for it to end. */
const launchDetached: Launch = (file, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      detached: true,
      stdio: "ignore",
      shell: false,
      windowsHide: true,
    });
    child.once("error", () =>
      reject(new HostScreenError("The app could not be opened.", "not-opened")),
    );
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });

/** A folder this Mac does not have, or that can't be read, holds no apps. */
async function directoryEntries(dir: string) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

export function macInstalledApps(options: {
  roots: string[];
  /** Runs a program to completion; rejects when it fails. */
  run?: Launch;
}): InstalledApps {
  const run: Launch =
    options.run ??
    (async (file, args) => {
      await promisify(execFile)(file, args, { timeout: 15_000 });
    });
  async function bundles(dir: string, depth: number): Promise<string[]> {
    const entries = await directoryEntries(dir);
    const found = await Promise.all(
      entries.map(async (entry) => {
        const file = path.join(dir, entry.name);
        if (entry.name.endsWith(".app")) return [file];
        // One level into folders vendors make, such as /Applications/Utilities.
        return depth > 0 && entry.isDirectory() && !entry.name.startsWith(".")
          ? bundles(file, depth - 1)
          : [];
      }),
    );
    return found.flat();
  }
  async function app(bundle: string): Promise<InstalledApp> {
    const name = path.basename(bundle, ".app");
    const plist = await readFile(path.join(bundle, "Contents", "Info.plist"), "utf8").catch(
      () => "",
    );
    const value = (key: string) =>
      new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`).exec(plist)?.[1]?.trim();
    const names = [
      name,
      value("CFBundleDisplayName"),
      value("CFBundleName"),
      value("CFBundleIdentifier"),
    ];
    return {
      name,
      programs: [...new Set(names.flatMap((said) => (said ? [said.toLowerCase()] : [])))],
      launch: ["/usr/bin/open", bundle],
      openPage: ["/usr/bin/open", "-a", bundle],
    };
  }
  return {
    list: remembered(async () => {
      const found = await Promise.all(options.roots.map((root) => bundles(root, 1)));
      return Promise.all(found.flat().map(app));
    }),
    async start([file, ...args], page) {
      await run(file, page ? [...args, page] : args).catch(() => {
        throw new HostScreenError("The app could not be opened.", "not-opened");
      });
    },
  };
}

/**
 * Constant, with no name or other input in it. Prints the Start menu's own list of apps, a line
 * each. It uses no cmdlets: loading PowerShell's modules in the bare environment it is given takes
 * 10 to 20 seconds, and without them it takes about one.
 */
const START_MENU_APPS = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$shell = [Activator]::CreateInstance([Type]::GetTypeFromProgID('Shell.Application'))
foreach ($item in $shell.NameSpace('shell:AppsFolder').Items()) {
  $target = $item.ExtendedProperty('System.Link.TargetParsingPath')
  [Console]::Out.WriteLine([string]::Join([string][char]31, @([string]$item.Name, [string]$item.Path, [string]$target)))
}
`;

export function windowsInstalledApps(options: {
  systemRoot: string;
  /** Runs a program and returns what it printed. */
  read?: (file: string, args: string[]) => Promise<string>;
  launch?: Launch;
}): InstalledApps {
  const windows = path.win32;
  const read =
    options.read ??
    (async (file: string, args: string[]) =>
      (
        await promisify(execFile)(file, args, {
          env: getDefaultEnvironment(),
          windowsHide: true,
          timeout: 30_000,
          maxBuffer: 8 * 1024 * 1024,
        })
      ).stdout);
  const launch = options.launch ?? launchDetached;
  const explorer = windows.join(options.systemRoot, "explorer.exe");
  const powershell = windows.join(
    options.systemRoot,
    "System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  );
  return {
    list: remembered(async () => {
      const printed = await read(powershell, [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        START_MENU_APPS,
      ]).catch(() => {
        throw new HostScreenError("The list of installed apps could not be read.");
      });
      return printed.split(/\r?\n/).flatMap((line): InstalledApp[] => {
        const [name, id, target] = line.split("\u001f");
        if (!name?.trim() || !id) return [];
        // Some shortcuts keep the quotes a path with spaces needs.
        const program = target?.replaceAll('"', "").trim() || undefined;
        // The Start menu also lists manuals, web links and uninstallers.
        if (program && !/\.exe$/i.test(program)) return [];
        if (/^https?:|["\r\n]/i.test(id) || /uninstall/i.test(name)) return [];
        return [
          {
            name: name.trim(),
            programs: program ? [windows.basename(program).toLowerCase().slice(0, -4)] : [],
            launch: [explorer, `shell:AppsFolder\\${id}`],
            ...(program && windows.isAbsolute(program) ? { openPage: [program] as const } : {}),
          },
        ];
      });
    }),
    start: ([file, ...args], page) => launch(file, page ? [...args, page] : args),
  };
}
