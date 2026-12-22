import { mkdir } from "node:fs/promises";
import path from "node:path";
import { bestEffort } from "@lares/logging";
import { handleIpc } from "../ipc/ipc.js";
import { readPrivateFile, writePrivateFile } from "../setup/setup-store.js";

/** The newest version whose What's new this computer has dealt with. */
const FILE_NAME = "whats-new.json";

function isNewer(version: string, than: string): boolean {
  const parts = (value: string) => (value.split("-")[0] ?? "").split(".").map(Number);
  const before = parts(than);
  for (const [index, part] of parts(version).entries()) {
    const other = before[index] ?? 0;
    if (part !== other) return part > other;
  }
  return false;
}

async function readSeen(file: string): Promise<string | null> {
  const raw = await readPrivateFile(file, 1024);
  if (raw === null) return null;
  try {
    const { version } = JSON.parse(raw) as { version?: unknown };
    return typeof version === "string" ? version : null;
  } catch {
    return null;
  }
}

/**
 * Whether this launch follows an update. With nothing recorded, an app that was already set up
 * comes from a release that did not keep the record; one that was not is a fresh install.
 */
export async function createWhatsNew(
  userDataDir: string,
  { version, packaged }: { version: string; packaged: boolean },
  setUpBefore: boolean,
) {
  const file = path.join(userDataDir, FILE_NAME);
  const record = async () => {
    await mkdir(userDataDir, { recursive: true });
    await writePrivateFile(file, `${JSON.stringify({ version })}\n`);
  };
  let pending: string | null = null;
  // A build that cannot update has no update to report.
  if (packaged) {
    const seen = await readSeen(file);
    if (seen === null && !setUpBefore) await bestEffort("record the first version", record());
    else if (seen === null || isNewer(version, seen)) pending = version;
  }
  return {
    pending: () => pending,
    async seen() {
      if (pending === null) return;
      pending = null;
      await record();
    },
  };
}

export async function registerWhatsNewIpc(...args: Parameters<typeof createWhatsNew>) {
  const whatsNew = await createWhatsNew(...args);
  handleIpc("desktop.whatsNew.pending", whatsNew.pending);
  handleIpc("desktop.whatsNew.seen", whatsNew.seen);
}
