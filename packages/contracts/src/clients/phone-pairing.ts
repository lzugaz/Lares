import { isPrivateNetworkHost, normalizeServerUrl } from "./network-host.js";

export const PHONE_PAIRING_CODE_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
export const MAX_PAIRED_DEVICE_NAME_LENGTH = 80;

export type DesktopPhoneAccessMode = "off" | "lan" | "relay" | "https";

export type DesktopPhoneAccessConfig =
  | { mode: "off" }
  | { mode: "lan" }
  /** Away from home through the relay; `relayUrl` only when the person runs their own. */
  | { mode: "relay"; relayUrl?: string }
  | { mode: "https"; origin: string };

export interface DesktopPhoneAccessState {
  mode: DesktopPhoneAccessMode;
  /** The origin a phone should connect to while phone access is enabled, or null when off/unavailable. */
  reachableOrigin: string | null;
  /** Detected private LAN origin for this host (`http://<lan-ip>:<port>`), when an IPv4 interface is present. */
  lanOrigin: string | null;
  /** Saved HTTPS origin when configured for away-from-home access. */
  httpsOrigin: string | null;
  /** The relay in use when the person set their own, else null. Absent on older releases. */
  relayUrl?: string | null;
  /** Why the change just asked for was not made; nothing else was changed. */
  problem?: "no-keychain" | "relay-unreachable";
  /** Loopback port the managed web server listens on, for an HTTPS reverse proxy or tunnel. */
  localPort: number;
}

export interface LaresDesktopPhoneAccess {
  /** Null when the app is not connected to its own `This computer` server. */
  state: () => Promise<DesktopPhoneAccessState | null>;
  /** Saves the explicit access mode and restarts the local stack so bind/origin changes apply. */
  update: (config: DesktopPhoneAccessConfig) => Promise<DesktopPhoneAccessState | null>;
  /** The pairing link for a server pairing `code`, in relay mode. Absent on older releases. */
  relayPairingLink?: (code: string) => Promise<string | null>;
  /** Drops a relay phone's connections and forgets its key; every phone without `sessionId`. */
  revoke?: (sessionId?: string) => Promise<void>;
}

/** The relay Lares uses unless the person sets their own (`docs/phone-relay.md`). */
export const DEFAULT_PHONE_RELAY_URL = "wss://relay.uselares.dev";

/** The address a computer's caller is recorded under when it came through the encrypted channel. */
export const PHONE_CHANNEL_CLIENT_IP = "192.0.2.1";

const RELAY_HOST_SUFFIX = ".relay.lares.invalid";
const ROOM_ID = /^[0-9a-f]{40}$/;
const BASE64URL_32_BYTES = /^[A-Za-z0-9_-]{43}$/;

/**
 * The server address the phone app files a computer under when it was paired for away from home.
 * `.invalid` never resolves, so a request the app's transport did not catch goes nowhere.
 */
export function computerOrigin(roomId: string): string {
  return `https://${roomId}${RELAY_HOST_SUFFIX}`;
}

export function computerRoomId(serverOrigin: string): string | null {
  try {
    const { protocol, hostname } = new URL(serverOrigin);
    const roomId = hostname.slice(0, -RELAY_HOST_SUFFIX.length);
    return protocol === "https:" && hostname.endsWith(RELAY_HOST_SUFFIX) && ROOM_ID.test(roomId)
      ? roomId
      : null;
  } catch {
    return null;
  }
}

/** A relay address: `wss://` anywhere, `ws://` only on a private network. Origin only. */
export function normalizeRelayUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `wss://${trimmed}`);
  } catch {
    return null;
  }
  const scheme = url.protocol === "https:" ? "wss:" : url.protocol;
  if (scheme !== "wss:" && !(scheme === "ws:" && isPrivateNetworkHost(url.hostname))) return null;
  if (!url.hostname || url.username || url.password || url.search || url.hash) return null;
  return url.pathname === "/" || url.pathname === "" ? `${scheme}//${url.host}` : null;
}

/** What a relay pairing code tells the phone about the computer, beside the server's code. */
export interface PairingComputer {
  relayUrl: string;
  roomId: string;
  /** base64url of the computer's long-term public key. */
  key: string;
  /** base64url of the one-time secret mixed into the pairing handshake. */
  secret: string;
  /** `host:port` on the home network. */
  lan: string[];
}

export function buildRelayPairingUrl(code: string, computer: PairingComputer): string {
  const params = new URLSearchParams({
    server: computerOrigin(computer.roomId),
    code,
    relay: computer.relayUrl,
    key: computer.key,
    secret: computer.secret,
  });
  for (const address of computer.lan) params.append("lan", address);
  return `lares://pair?${params.toString()}`;
}

export function parsePairingComputer(params: {
  server: string;
  relay: string;
  key: string;
  secret: string;
  lan: readonly string[];
}): PairingComputer | null {
  const roomId = computerRoomId(params.server);
  const relayUrl = normalizeRelayUrl(params.relay);
  if (!roomId || !relayUrl) return null;
  if (!BASE64URL_32_BYTES.test(params.key) || !BASE64URL_32_BYTES.test(params.secret)) return null;
  return {
    relayUrl,
    roomId,
    key: params.key,
    secret: params.secret,
    lan: params.lan.filter((entry) => /^[0-9.]{7,15}:\d{1,5}$/.test(entry)).slice(0, 3),
  };
}

export interface PairedPhoneSession {
  sessionId: string;
  deviceName: string;
  createdAt: string;
  updatedAt: string;
  ipAddress: string | null;
}

export interface PhonePairingCodeResponse {
  code: string;
  expiresAt: string;
}

export interface PhonePairingListResponse {
  sessions: PairedPhoneSession[];
}

type ParsedPhonePairingUrl =
  | { ok: true; server: string; code: string; computer?: PairingComputer }
  | { ok: false; reason: "invalid-url" | "insecure-http" | "invalid-code" };

/** Validates an explicit HTTPS origin for away-from-home phone access (no credentials, path, or query). */
export function normalizeHttpsOrigin(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (!url.hostname || url.username !== "" || url.password !== "") return null;
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") return null;
  return url.origin;
}

/** Builds a `lares://pair` deep link for QR scanning or manual copy between desktop and mobile. */
export function buildPhonePairingUrl(serverOrigin: string, code: string): string | null {
  const normalized = normalizeServerUrl(serverOrigin);
  if (!normalized) return null;
  if (!PHONE_PAIRING_CODE_PATTERN.test(code)) return null;
  const params = new URLSearchParams({ server: normalized, code });
  return `lares://pair?${params.toString()}`;
}

/** Validates raw `server` and `code` pairing parameters from a deep link or URL. */
export function parsePhonePairingParams(
  rawServerInput: string,
  rawCodeInput: string,
): ParsedPhonePairingUrl {
  const rawServer = rawServerInput.trim();
  const code = rawCodeInput.trim();
  if (!rawServer) return { ok: false, reason: "invalid-url" };

  let serverUrl: URL;
  try {
    serverUrl = new URL(rawServer);
  } catch {
    return { ok: false, reason: "invalid-url" };
  }
  if (serverUrl.protocol !== "http:" && serverUrl.protocol !== "https:") {
    return { ok: false, reason: "invalid-url" };
  }
  if (
    !serverUrl.hostname ||
    serverUrl.username !== "" ||
    serverUrl.password !== "" ||
    serverUrl.pathname !== "/" ||
    serverUrl.search !== "" ||
    serverUrl.hash !== ""
  ) {
    return { ok: false, reason: "invalid-url" };
  }
  if (serverUrl.protocol === "http:" && !isPrivateNetworkHost(serverUrl.hostname)) {
    return { ok: false, reason: "insecure-http" };
  }
  if (!PHONE_PAIRING_CODE_PATTERN.test(code)) {
    return { ok: false, reason: "invalid-code" };
  }
  return { ok: true, server: serverUrl.origin, code };
}

/** Parses and validates a `lares://pair?server=...&code=...` deep link or pasted pairing link. */
export function parsePhonePairingUrl(input: string): ParsedPhonePairingUrl {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, reason: "invalid-url" };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "invalid-url" };
  }
  if (parsed.protocol !== "lares:" || parsed.hostname.toLowerCase() !== "pair") {
    return { ok: false, reason: "invalid-url" };
  }
  const server = parsed.searchParams.get("server") ?? "";
  const result = parsePhonePairingParams(server, parsed.searchParams.get("code") ?? "");
  if (!result.ok || !parsed.searchParams.has("relay")) return result;
  const computer = parsePairingComputer({
    server,
    relay: parsed.searchParams.get("relay") ?? "",
    key: parsed.searchParams.get("key") ?? "",
    secret: parsed.searchParams.get("secret") ?? "",
    lan: parsed.searchParams.getAll("lan"),
  });
  return computer ? { ...result, computer } : { ok: false, reason: "invalid-url" };
}
