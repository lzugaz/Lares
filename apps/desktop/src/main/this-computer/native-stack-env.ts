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
