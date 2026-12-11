import { describe, expect, it } from "vitest";
import { isLocalOwnerKey, localOwnerKey } from "./local-owner.js";

const token = "ab".repeat(32);

describe("local owner key", () => {
  it("is derived from the stack token and is not the token", () => {
    expect(localOwnerKey(token)).toMatch(/^[a-f0-9]{64}$/);
    expect(localOwnerKey(token)).not.toBe(token);
    expect(localOwnerKey(token)).not.toBe(localOwnerKey("cd".repeat(32)));
  });

  it("accepts exactly that key", () => {
    expect(isLocalOwnerKey(token, localOwnerKey(token))).toBe(true);
  });

  it.each([
    undefined,
    null,
    "",
    "0".repeat(64),
    token,
    localOwnerKey(token).toUpperCase(),
    `${localOwnerKey(token)}0`,
    localOwnerKey("cd".repeat(32)),
  ])("refuses %s", (supplied) => {
    expect(isLocalOwnerKey(token, supplied)).toBe(false);
  });
});
