import { constants } from "node:fs";
import { lstat, open, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

/** The server may read folders the person names only where the deployment turns this on. */
const KNOWLEDGE_FOLDERS_ENV = "LARES_KNOWLEDGE_FOLDERS";

export const KNOWLEDGE_LIMITS = {
  files: 5_000,
  fileBytes: 2 * 1024 * 1024,
  depth: 12,
  folders: 8,
} as const;

/** Plain text only. PDFs and office documents need an extractor this server does not bundle. */
const TEXT_EXTENSIONS = new Set([".txt", ".md", ".markdown", ".rst", ".org", ".csv", ".tsv"]);
const SKIPPED_FOLDERS = new Set(["node_modules"]);
// Keys, certificates, key stores and files named for credentials are never read.
const CREDENTIAL_FILE =
  /^(id_(rsa|dsa|ecdsa|ed25519)|credentials?|secrets?|passwords?)(\.|$)|\.env(\.|$)/i;
const CREDENTIAL_EXTENSIONS = new Set([
  ".pem",
  ".key",
  ".p12",
  ".pfx",
  ".kdbx",
  ".keystore",
  ".jks",
]);
const SYSTEM_ROOTS = [
  "/etc",
  "/proc",
  "/sys",
  "/dev",
  "/boot",
  "/bin",
  "/sbin",
  "/usr",
  "/root",
  "/System",
  "/Library",
];
const WINDOWS_SYSTEM = /^[a-z]:\\(windows|program files|programdata)(\\|$)/i;

export function knowledgeFoldersEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[KNOWLEDGE_FOLDERS_ENV]?.trim().toLowerCase() === "on";
}

/** Whether a file or folder name is one the index never reads: hidden, or named for a credential. */
function isExcludedName(name: string): boolean {
  return name.startsWith(".") || CREDENTIAL_FILE.test(name) || SKIPPED_FOLDERS.has(name);
}

export class KnowledgeFolderRefusal extends Error {}

/**
 * The real path of a folder the person chose, or a refusal saying why it cannot be indexed:
 * a folder that is missing, hidden or inside a hidden one, the home folder itself, or a system folder.
 */
export async function checkKnowledgeFolder(chosen: string): Promise<string> {
  if (!path.isAbsolute(chosen)) throw new KnowledgeFolderRefusal("Choose a full folder path.");
  let real: string;
  try {
    real = await realpath(chosen);
    if (!(await stat(real)).isDirectory()) throw new Error("not a folder");
  } catch {
    throw new KnowledgeFolderRefusal("That folder does not exist or cannot be read.");
  }
  const home = await realpath(homedir()).catch(() => homedir());
  const hidden = real.split(path.sep).some((part) => part.startsWith(".") && part.length > 1);
  const system =
    SYSTEM_ROOTS.some((root) => real === root || real.startsWith(`${root}/`)) ||
    WINDOWS_SYSTEM.test(real);
  if (hidden || system || real === home || real === path.parse(real).root)
    throw new KnowledgeFolderRefusal(
      "Choose a folder of documents, not a hidden or system folder.",
    );
  return real;
}

type ScannedFile = { relative: string; mtimeMs: number; size: number };

/**
 * The readable text files under a folder. Symbolic links are never followed, so nothing outside
 * the folder is reached through one; hidden and credential files are skipped, and so are files
 * past the size limit or the limit on how many are indexed.
 */
export async function scanFolder(
  root: string,
): Promise<{ files: ScannedFile[]; skipped: number; truncated: boolean }> {
  const files: ScannedFile[] = [];
  let skipped = 0;
  let truncated = false;
  const walk = async (directory: string, depth: number): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (files.length >= KNOWLEDGE_LIMITS.files) {
        truncated = true;
        return;
      }
      if (isExcludedName(entry.name) || entry.isSymbolicLink()) {
        skipped += 1;
        continue;
      }
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (depth < KNOWLEDGE_LIMITS.depth) await walk(full, depth + 1);
        continue;
      }
      const extension = path.extname(entry.name).toLowerCase();
      if (
        !entry.isFile() ||
        !TEXT_EXTENSIONS.has(extension) ||
        CREDENTIAL_EXTENSIONS.has(extension)
      ) {
        skipped += 1;
        continue;
      }
      const info = await lstat(full);
      if (info.size > KNOWLEDGE_LIMITS.fileBytes || info.size === 0) {
        skipped += 1;
        continue;
      }
      files.push({ relative: path.relative(root, full), mtimeMs: info.mtimeMs, size: info.size });
    }
  };
  await walk(root, 0);
  return { files, skipped, truncated };
}

/** A file's text, or undefined when it is not plain text, grew past the limit, or became a link. */
export async function readTextFile(root: string, relative: string): Promise<string | undefined> {
  const full = path.resolve(root, relative);
  if (!full.startsWith(`${root}${path.sep}`)) return undefined;
  const handle = await open(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > KNOWLEDGE_LIMITS.fileBytes) return undefined;
    const text = await handle.readFile("utf8");
    return text.includes("\0") ? undefined : text;
  } finally {
    await handle.close();
  }
}
