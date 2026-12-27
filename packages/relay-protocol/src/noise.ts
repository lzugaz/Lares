/**
 * The Noise Protocol Framework (revision 34), limited to the two patterns Lares uses:
 * `Noise_IK_25519_ChaChaPoly_SHA256` for sessions and `Noise_IKpsk2_25519_ChaChaPoly_SHA256` when
 * a phone pairs. The primitives are the audited noble libraries; this file only sequences them as
 * the specification says, and `noise.test.ts` checks it against published test vectors.
 */
import { chacha20poly1305 } from "@noble/ciphers/chacha";
import { x25519 } from "@noble/curves/ed25519";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha2";
import { concatBytes, utf8ToBytes } from "@noble/hashes/utils";

export const DH_LENGTH = 32;
export const TAG_LENGTH = 16;
export const MAX_NOISE_MESSAGE = 65_535;
/** Messages one direction may send on a key. A session reconnects long before the 2^64 the specification allows. */
export const MAX_NONCE = 2 ** 32;

export type RandomBytes = (length: number) => Uint8Array;
export interface KeyPair {
  secretKey: Uint8Array;
  publicKey: Uint8Array;
}

export function generateKeyPair(random: RandomBytes): KeyPair {
  const secretKey = random(DH_LENGTH);
  return { secretKey, publicKey: x25519.getPublicKey(secretKey) };
}

export function keyPairFromSecret(secretKey: Uint8Array): KeyPair {
  return { secretKey, publicKey: x25519.getPublicKey(secretKey) };
}

export class CipherState {
  private counter = 0;
  constructor(
    private readonly key: Uint8Array,
    private readonly limit = MAX_NONCE,
  ) {}

  private nonce(): Uint8Array {
    if (this.counter >= this.limit) throw new Error("Noise nonce exhausted");
    const nonce = new Uint8Array(12);
    const view = new DataView(nonce.buffer);
    view.setUint32(4, this.counter % 2 ** 32, true);
    view.setUint32(8, Math.floor(this.counter / 2 ** 32), true);
    return nonce;
  }

  encrypt(plaintext: Uint8Array, ad: Uint8Array = EMPTY): Uint8Array {
    const out = chacha20poly1305(this.key, this.nonce(), ad).encrypt(plaintext);
    this.counter += 1;
    return out;
  }

  /** Throws on a changed, replayed, reordered or missing message: each has one place in the sequence. */
  decrypt(ciphertext: Uint8Array, ad: Uint8Array = EMPTY): Uint8Array {
    const out = chacha20poly1305(this.key, this.nonce(), ad).decrypt(ciphertext);
    this.counter += 1;
    return out;
  }
}

const EMPTY = new Uint8Array(0);

type Token = "e" | "s" | "es" | "se" | "ee" | "ss" | "psk";

export interface HandshakeOptions {
  initiator: boolean;
  prologue: Uint8Array;
  staticKey: KeyPair;
  /** The responder's static public key; the initiator must already know it (the K in IK). */
  remoteStatic?: Uint8Array;
  /** Present turns the pattern into IKpsk2: a one-time secret both sides must hold. */
  psk?: Uint8Array;
  random: RandomBytes;
}

export interface HandshakeResult {
  send: CipherState;
  receive: CipherState;
  handshakeHash: Uint8Array;
  remoteStatic: Uint8Array;
}

export class Handshake {
  private h: Uint8Array;
  private ck: Uint8Array;
  private cipher: CipherState | null = null;
  private e: KeyPair | null = null;
  private re: Uint8Array | null = null;
  private rs: Uint8Array | null;
  private step = 0;
  private readonly patterns: Token[][];
  result: HandshakeResult | null = null;

  constructor(private readonly options: HandshakeOptions) {
    const psk = options.psk;
    if (psk && psk.length !== 32) throw new Error("Noise PSK must be 32 bytes");
    const name = utf8ToBytes(`Noise_IK${psk ? "psk2" : ""}_25519_ChaChaPoly_SHA256`);
    this.h = name.length <= 32 ? concatBytes(name, new Uint8Array(32 - name.length)) : sha256(name);
    this.ck = this.h;
    this.rs = options.initiator ? (options.remoteStatic ?? null) : null;
    const responderStatic = options.initiator ? this.rs : options.staticKey.publicKey;
    if (!responderStatic || responderStatic.length !== DH_LENGTH) {
      throw new Error("Noise IK needs the responder's static key");
    }
    this.mixHash(options.prologue);
    this.mixHash(responderStatic);
    this.patterns = [["e", "es", "s", "ss"], psk ? ["e", "ee", "se", "psk"] : ["e", "ee", "se"]];
  }

  private mixHash(data: Uint8Array) {
    this.h = sha256(concatBytes(this.h, data));
  }

  private derive(input: Uint8Array, outputs: number): Uint8Array[] {
    const out = hkdf(sha256, input, this.ck, EMPTY, 32 * outputs);
    return Array.from({ length: outputs }, (_, i) => out.slice(32 * i, 32 * (i + 1)));
  }

  private mixKey(input: Uint8Array) {
    const [ck, key] = this.derive(input, 2) as [Uint8Array, Uint8Array];
    this.ck = ck;
    this.cipher = new CipherState(key);
  }

  private mixKeyAndHash(input: Uint8Array) {
    const [ck, hash, key] = this.derive(input, 3) as [Uint8Array, Uint8Array, Uint8Array];
    this.ck = ck;
    this.mixHash(hash);
    this.cipher = new CipherState(key);
  }

  private encryptAndHash(plaintext: Uint8Array): Uint8Array {
    const out = this.cipher ? this.cipher.encrypt(plaintext, this.h) : plaintext;
    this.mixHash(out);
    return out;
  }

  private decryptAndHash(data: Uint8Array): Uint8Array {
    const out = this.cipher ? this.cipher.decrypt(data, this.h) : data;
    this.mixHash(data);
    return out;
  }

  private mixDh(token: "es" | "se" | "ee" | "ss") {
    const { initiator, staticKey } = this.options;
    const [mine, theirs] =
      token === "ee"
        ? [this.e, this.re]
        : token === "ss"
          ? [staticKey, this.rs]
          : (token === "es") === initiator
            ? [this.e, this.rs]
            : [staticKey, this.re];
    if (!mine || !theirs) throw new Error("Noise handshake out of order");
    // noble refuses the all-zero shared secret a low-order point would give.
    this.mixKey(x25519.getSharedSecret(mine.secretKey, theirs));
  }

  private writing(): boolean {
    if (this.result || this.step > 1) throw new Error("Noise handshake already finished");
    return (this.step === 0) === this.options.initiator;
  }

  writeMessage(payload: Uint8Array = EMPTY): Uint8Array {
    if (!this.writing()) throw new Error("Noise handshake expected a read");
    const parts: Uint8Array[] = [];
    for (const token of this.patterns[this.step]!) {
      if (token === "e") {
        this.e = generateKeyPair(this.options.random);
        parts.push(this.e.publicKey);
        this.mixHash(this.e.publicKey);
        if (this.options.psk) this.mixKey(this.e.publicKey);
      } else if (token === "s") {
        parts.push(this.encryptAndHash(this.options.staticKey.publicKey));
      } else if (token === "psk") {
        this.mixKeyAndHash(this.options.psk!);
      } else this.mixDh(token);
    }
    parts.push(this.encryptAndHash(payload));
    this.advance();
    return concatBytes(...parts);
  }

  readMessage(message: Uint8Array): Uint8Array {
    if (this.writing()) throw new Error("Noise handshake expected a write");
    if (message.length > MAX_NOISE_MESSAGE) throw new Error("Noise message too large");
    let offset = 0;
    const take = (length: number) => {
      if (offset + length > message.length) throw new Error("Noise message truncated");
      offset += length;
      return message.slice(offset - length, offset);
    };
    for (const token of this.patterns[this.step]!) {
      if (token === "e") {
        this.re = take(DH_LENGTH);
        this.mixHash(this.re);
        if (this.options.psk) this.mixKey(this.re);
      } else if (token === "s") {
        this.rs = this.decryptAndHash(take(DH_LENGTH + (this.cipher ? TAG_LENGTH : 0)));
      } else if (token === "psk") {
        this.mixKeyAndHash(this.options.psk!);
      } else this.mixDh(token);
    }
    const payload = this.decryptAndHash(message.slice(offset));
    this.advance();
    return payload;
  }

  /** The other side's static key, known to the responder once it has read the first message. */
  get remoteStaticKey(): Uint8Array | null {
    return this.rs;
  }

  private advance() {
    this.step += 1;
    if (this.step < 2) return;
    const [first, second] = this.derive(EMPTY, 2) as [Uint8Array, Uint8Array];
    const { initiator } = this.options;
    this.result = {
      send: new CipherState(initiator ? first : second),
      receive: new CipherState(initiator ? second : first),
      handshakeHash: this.h,
      remoteStatic: this.rs!,
    };
  }
}
