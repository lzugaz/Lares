import { createCipheriv, createDecipheriv, randomBytes, scrypt } from "node:crypto";
import * as z from "zod";

/**
 * Seals an export's passwords and keys under the passphrase the person typed: scrypt, then
 * AES-256-GCM. The work factor is fixed here rather than read from the file, so a crafted archive
 * cannot make the importing server spend more on it. A change to any of it takes a new version.
 */
const SCRYPT = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 } as const;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const CONTEXT = Buffer.from("lares-account-export-secrets:v1");

const base64 = (bytes: number) =>
  z
    .base64()
    .transform((value) => Buffer.from(value, "base64"))
    .refine((value) => value.length === bytes);

const EnvelopeSchema = z.object({
  version: z.literal(1),
  salt: base64(SALT_BYTES),
  iv: base64(IV_BYTES),
  tag: base64(TAG_BYTES),
  data: z.base64(),
});

function deriveKey(passphrase: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // The same passphrase typed on another computer may arrive composed differently.
    scrypt(passphrase.normalize("NFKC"), salt, 32, SCRYPT, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

export async function sealWithPassphrase(plaintext: string, passphrase: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", await deriveKey(passphrase, salt), iv);
  cipher.setAAD(CONTEXT);
  const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return JSON.stringify({
    version: 1,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  });
}

/** Null when the passphrase is wrong or the file was changed, which look the same. */
export async function openWithPassphrase(
  envelope: string,
  passphrase: string,
): Promise<string | null> {
  let raw: unknown;
  try {
    raw = JSON.parse(envelope);
  } catch {
    return null;
  }
  const parsed = EnvelopeSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { salt, iv, tag, data } = parsed.data;
  const decipher = createDecipheriv("aes-256-gcm", await deriveKey(passphrase, salt), iv, {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(CONTEXT);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString(
      "utf8",
    );
  } catch {
    return null;
  }
}
