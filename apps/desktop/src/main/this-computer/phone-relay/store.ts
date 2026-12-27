/**
 * This computer's relay identity and the phones allowed to use it, sealed with the system keychain
 * like the device token. Nothing here is ever logged.
 */
import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { bestEffort } from "@lares/logging";
import { fromBase64Url, toBase64Url } from "@lares/relay-protocol";
import type { DeviceTokenCipher } from "../../devices/user-device.js";
import { readPrivateFile, writePrivateFile } from "../../setup/setup-store.js";

const PHONE_RELAY_FILE = ".desktop-phone-relay.json";
const MAX_BYTES = 64 * 1024;
export const MAX_RELAY_PHONES = 16;

interface EnrolledPhone {
  /** base64url public key the phone proved it holds. */
  key: string;
  sessionId: string;
  /** The phone's session token, sealed with the rest, to ask the server whether it still exists. */
  token: string;
}

export interface RelayIdentity {
  noiseSecret: Uint8Array;
  roomSecret: Uint8Array;
  lanPort: number;
  phones: EnrolledPhone[];
}

export function newRelayIdentity(): RelayIdentity {
  return {
    noiseSecret: new Uint8Array(randomBytes(32)),
    roomSecret: new Uint8Array(randomBytes(32)),
    lanPort: 0,
    phones: [],
  };
}

export class RelayStore {
  private writing: Promise<void> = Promise.resolve();

  constructor(
    private readonly stackDir: string,
    private readonly cipher: DeviceTokenCipher,
  ) {}

  private get file() {
    return path.join(this.stackDir, PHONE_RELAY_FILE);
  }

  async available(): Promise<boolean> {
    return this.cipher.available();
  }

  async load(): Promise<RelayIdentity | null> {
    const raw = await readPrivateFile(this.file, MAX_BYTES);
    if (!raw) return null;
    try {
      const sealed = Buffer.from((JSON.parse(raw) as { sealed: string }).sealed, "base64");
      const value = JSON.parse(await this.cipher.decrypt(sealed)) as Record<string, unknown>;
      const noiseSecret = fromBase64Url(String(value.noiseSecret));
      const roomSecret = fromBase64Url(String(value.roomSecret));
      if (noiseSecret?.length !== 32 || roomSecret?.length !== 32) return null;
      const phones = Array.isArray(value.phones) ? (value.phones as EnrolledPhone[]) : [];
      return { noiseSecret, roomSecret, lanPort: Number(value.lanPort) || 0, phones };
    } catch {
      return null;
    }
  }

  save(identity: RelayIdentity): Promise<void> {
    const next = this.writing.then(async () => {
      const sealed = await this.cipher.encrypt(
        JSON.stringify({
          noiseSecret: toBase64Url(identity.noiseSecret),
          roomSecret: toBase64Url(identity.roomSecret),
          lanPort: identity.lanPort,
          phones: identity.phones,
        }),
      );
      await writePrivateFile(
        this.file,
        `${JSON.stringify({ sealed: sealed.toString("base64") })}\n`,
      );
    });
    this.writing = bestEffort("save phone relay keys", next);
    return next;
  }

  /** New keys next time: every phone and every pairing code for the old ones stops working. */
  async forget(): Promise<void> {
    await this.writing;
    await rm(this.file, { force: true });
  }
}
