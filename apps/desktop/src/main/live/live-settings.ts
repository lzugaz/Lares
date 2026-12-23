import path from "node:path";
import type { DesktopLiveSettings } from "@lares/contracts";
import { parseAskScreenSettings } from "../ask-screen/ask-screen-settings.js";
import { readPrivateFile, writePrivateFile } from "../setup/setup-store.js";

const DEFAULT_LIVE_SETTINGS: DesktopLiveSettings = {
  enabled: false,
  accelerator: "CommandOrControl+Shift+L",
};

const LIVE_FILE = "live-shortcut.json";
const MAX_BYTES = 1024;

export async function readLiveSettings(dir: string): Promise<DesktopLiveSettings> {
  const raw = await readPrivateFile(path.join(dir, LIVE_FILE), MAX_BYTES);
  if (!raw) return DEFAULT_LIVE_SETTINGS;
  try {
    return parseAskScreenSettings(JSON.parse(raw)) ?? DEFAULT_LIVE_SETTINGS;
  } catch {
    return DEFAULT_LIVE_SETTINGS;
  }
}

export async function writeLiveSettings(dir: string, settings: DesktopLiveSettings): Promise<void> {
  await writePrivateFile(path.join(dir, LIVE_FILE), `${JSON.stringify(settings)}\n`);
}
