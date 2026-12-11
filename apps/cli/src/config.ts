import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { adoptLegacyEnv } from "@lares/core/node/legacy-env";

export type CliConfig = { url: string; key: string };

function configFolder(env: NodeJS.ProcessEnv, name: string): string {
  const base = env.XDG_CONFIG_HOME || path.join(homedir(), ".config");
  return path.join(base, name, "config.json");
}

export function configPath(env: NodeJS.ProcessEnv = process.env): string {
  return configFolder(env, "lares");
}

/** The server and key to use: environment first, then what `lares login` saved. */
export async function loadConfig(
  given: NodeJS.ProcessEnv = process.env,
): Promise<CliConfig | null> {
  const env = { ...given };
  adoptLegacyEnv(env);
  const fromEnv = (url: string, key: string) => ({ url: url.replace(/\/+$/, ""), key });
  // The environment alone is enough; a broken saved file must not stand in its way.
  if (env.LARES_URL && env.LARES_API_KEY) return fromEnv(env.LARES_URL, env.LARES_API_KEY);
  let saved: Partial<CliConfig> = {};
  // compat-shim(after v0.23.0): the login saved under the folder from before the rename.
  for (const file of [configPath(env), configFolder(env, "rakazo")]) {
    try {
      saved = JSON.parse(await readFile(file, "utf8")) as Partial<CliConfig>;
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  const url = env.LARES_URL || saved.url;
  // A saved key goes only to the server it was saved for, never to one the environment names.
  const sameServer = !env.LARES_URL || env.LARES_URL.replace(/\/+$/, "") === saved.url;
  const key = env.LARES_API_KEY || (sameServer ? saved.key : undefined);
  return url && key ? { url: url.replace(/\/+$/, ""), key } : null;
}

/** Saved readable by this user only, since the key acts as them. */
export async function saveConfig(
  config: CliConfig,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const file = configPath(env);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  // A mode given on creation leaves an existing folder or file as open as it was.
  await chmod(path.dirname(file), 0o700);
  // A new file replaces the old one, so the key never sits in a file others can read.
  const fresh = `${file}.${process.pid}.tmp`;
  await writeFile(fresh, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  await rename(fresh, file);
  return file;
}
