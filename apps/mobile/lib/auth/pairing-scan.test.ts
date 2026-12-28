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
});
