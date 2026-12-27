import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import { describe, expect, it } from "vitest";
import { CipherState, Handshake, keyPairFromSecret } from "./noise.js";
import fixtures from "./noise-vectors.json" with { type: "json" };

describe("published Noise vectors", () => {
  it.each(fixtures.vectors)("$protocol_name", (vector) => {
    const psk = "init_psks" in vector ? vector.init_psks?.[0] : undefined;
    const build = (initiator: boolean) =>
      new Handshake({
        initiator,
        prologue: hexToBytes(initiator ? vector.init_prologue : vector.resp_prologue),
        staticKey: keyPairFromSecret(
          hexToBytes(initiator ? vector.init_static : vector.resp_static),
        ),
        ...(initiator ? { remoteStatic: hexToBytes(vector.init_remote_static) } : {}),
        ...(psk ? { psk: hexToBytes(psk) } : {}),
        random: () => hexToBytes(initiator ? vector.init_ephemeral : vector.resp_ephemeral),
      });
    const initiator = build(true);
    const responder = build(false);
    vector.messages.forEach((message, index) => {
      const fromInitiator = index % 2 === 0;
      const [writer, reader] = fromInitiator ? [initiator, responder] : [responder, initiator];
      const payload = hexToBytes(message.payload);
      if (index < 2) {
        const sent = writer.writeMessage(payload);
        expect(bytesToHex(sent)).toBe(message.ciphertext);
        expect(bytesToHex(reader.readMessage(sent))).toBe(message.payload);
      } else {
        const sent = writer.result!.send.encrypt(payload);
        expect(bytesToHex(sent)).toBe(message.ciphertext);
        expect(bytesToHex(reader.result!.receive.decrypt(sent))).toBe(message.payload);
      }
    });
    expect(bytesToHex(initiator.result!.handshakeHash)).toBe(vector.handshake_hash);
    expect(bytesToHex(responder.result!.handshakeHash)).toBe(vector.handshake_hash);
  });
});

describe("transport messages", () => {
  const pair = () => [new CipherState(new Uint8Array(32)), new CipherState(new Uint8Array(32))];

  it("refuses a replayed, reordered or truncated message", () => {
    const [send, receive] = pair() as [CipherState, CipherState];
    const first = send.encrypt(new Uint8Array([1]));
    const second = send.encrypt(new Uint8Array([2]));
    expect(() => receive.decrypt(second)).toThrow();
    expect(() => receive.decrypt(first.slice(0, -1))).toThrow();
    receive.decrypt(first);
    expect(() => receive.decrypt(first)).toThrow();
  });

  it("stops before a key runs out of nonces", () => {
    const state = new CipherState(new Uint8Array(32), 1);
    state.encrypt(new Uint8Array());
    expect(() => state.encrypt(new Uint8Array())).toThrow("exhausted");
  });
});
