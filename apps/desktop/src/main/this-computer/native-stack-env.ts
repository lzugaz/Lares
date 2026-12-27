import { homedir } from "node:os";
import path from "node:path";
import { INHERITED_ENV } from "./mac-runtime.js";

/** `.env` lines only Compose reads; the database owner login never reaches the API or worker. */
export const COMPOSE_ONLY =
  /^(?:POSTGRES_\w+|DATABASE_MIGRATION_URL|SANDBOX_SUPERVISOR_TOKEN|LARES_(?:COMPUTER_)?IMAGE(?:_TAG)?|BUSYBOX_IMAGE|LARES_WEB_BIND)$/;
/** What Compose hands the web service from `.env`. */
export const WEB_ENV = [
  "LARES_HOST",
  "LARES_ALLOWED_HOSTS",
  "LARES_CSP_SCRIPT_SRC",
  "LARES_CSP_CONNECT_SRC",
  "LARES_THEME",
  "CRISP_WEBSITE_ID",
  "LOG_LEVEL",
  "LOG_FORMAT",
];
/** The services whose logs rotate at each start. */
export const LOG_NAMES = [
  "postgres",
  "kokoro",
  "whisper",
  "searxng",
  "laya",
  "api",
  "worker",
  "web",
];

/** What every process this stack starts inherits. */
export function launchEnv(source: NodeJS.ProcessEnv): Record<string, string> {
  // A GUI launch may omit the directories where the user installs CLIs.
  const directories = [
    ...(source.PATH ?? "").split(":"),
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
    path.posix.join(source.HOME || homedir(), ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  const env: Record<string, string> = {
    PATH: [...new Set(directories.filter(Boolean))].join(":"),
  };
  for (const name of INHERITED_ENV) {
    const value = source[name];
    if (value) env[name] = value;
  }
  return env;
}
