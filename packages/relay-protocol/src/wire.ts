/** What both ends and the relay agree on outside the encrypted channel. */
import { ed25519 } from "@noble/curves/ed25519";
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils";

export const PROTOCOL = "lares-phone/1";
export const HANDSHAKE_MODE = { session: 1, pair: 2 } as const;
export type HandshakeMode = keyof typeof HANDSHAKE_MODE;

/** Largest WebSocket message either side or the relay accepts. */
export const MAX_WIRE_MESSAGE = 64 * 1024;
export const RELAY_PATH = /^\/v1\/rooms\/([0-9a-f]{40})\/(computer|phone)$/;
export const RELAY_CLOSE = {
  computerOffline: 4404,
  replaced: 4409,
  rejected: 4401,
  busy: 4429,
  tooLarge: 1009,
} as const;

/** Ties the handshake to this protocol, version, purpose and computer, so none can be swapped. */
export function handshakePrologue(mode: HandshakeMode, roomId: string): Uint8Array {
  return utf8ToBytes(`${PROTOCOL}|${mode}|${roomId}`);
}

/** The one-time secret of a pairing code, as the handshake's pre-shared key. */
export function pairingPsk(secret: Uint8Array): Uint8Array {
  return sha256(concatBytes(utf8ToBytes(`${PROTOCOL} pairing`), secret));
}

/** A room is named after its owner's signing key, so only that key can ever claim it. */
export function roomIdFor(roomPublicKey: Uint8Array): string {
  return bytesToHex(sha256(concatBytes(utf8ToBytes("lares-room/1"), roomPublicKey))).slice(0, 40);
}

export function roomPublicKey(roomSecret: Uint8Array): Uint8Array {
  return ed25519.getPublicKey(roomSecret);
}

const roomProof = (roomId: string, nonce: string) =>
  utf8ToBytes(`lares-room-auth/1|${roomId}|${nonce}`);

export function signRoomChallenge(roomSecret: Uint8Array, roomId: string, nonce: string) {
  return {
    t: "auth" as const,
    key: bytesToHex(roomPublicKey(roomSecret)),
    sig: bytesToHex(ed25519.sign(roomProof(roomId, nonce), roomSecret)),
  };
}

export function verifyRoomAuth(
  roomId: string,
  nonce: string,
  auth: { key?: unknown; sig?: unknown },
): boolean {
  try {
    if (typeof auth.key !== "string" || typeof auth.sig !== "string") return false;
    const key = hexToBytes(auth.key);
    return (
      roomIdFor(key) === roomId &&
      ed25519.verify(hexToBytes(auth.sig), roomProof(roomId, nonce), key)
    );
  } catch {
    return false;
  }
}
