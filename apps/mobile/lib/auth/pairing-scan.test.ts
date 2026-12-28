import { buildRelayPairingUrl, parsePhonePairingUrl } from "@lares/contracts";
import { describe, expect, it } from "vitest";
import { scannedPairingLink } from "./pairing-scan";

describe("scannedPairingLink", () => {
  it("reads Lares pairing codes only", () => {
    const link = "lares://pair?server=http%3A%2F%2F192.168.1.10%3A3000&code=abc";
    expect(scannedPairingLink(` ${link}\n`)).toBe(link);
    for (const other of [
      "https://example.com/pair?code=abc",
      "lares://thread?botId=1",
      "lares://pairing?code=abc",
      "WIFI:S:home;T:WPA;P:secret;;",
      "",
    ]) {
      expect(scannedPairingLink(other)).toBeNull();
    }
  });

  it("reads the longer away-from-home code whole", () => {
    const computer = {
      relayUrl: "wss://relay.example.test",
      roomId: "a".repeat(40),
      key: "k".repeat(43),
      secret: "s".repeat(43),
      lan: ["192.168.100.200:54321"],
    };
    const link = scannedPairingLink(buildRelayPairingUrl("c".repeat(43), computer))!;
    expect(parsePhonePairingUrl(link)).toMatchObject({ ok: true, computer });
  });
});
