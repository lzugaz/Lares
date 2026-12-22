import { describe, expect, it } from "vitest";
import { openWithPassphrase, sealWithPassphrase } from "./passphrase-crypto.js";

describe("export passphrase encryption", () => {
  it("opens only with the passphrase, and only unchanged", async () => {
    const sealed = await sealWithPassphrase("sk-fake-value", "correct horse battery");
    expect(sealed).not.toContain("sk-fake-value");
    expect(await openWithPassphrase(sealed, "correct horse battery")).toBe("sk-fake-value");
    expect(await openWithPassphrase(sealed, "correct horse batterY")).toBeNull();
    const envelope = JSON.parse(sealed) as { data: string };
    const bytes = Buffer.from(envelope.data, "base64");
    bytes[0] = bytes[0]! ^ 1;
    const changed = JSON.stringify({ ...envelope, data: bytes.toString("base64") });
    expect(await openWithPassphrase(changed, "correct horse battery")).toBeNull();
    expect(await openWithPassphrase("not json", "correct horse battery")).toBeNull();
  });
});
