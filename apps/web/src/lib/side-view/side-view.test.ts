import { describe, expect, it } from "vitest";
import { linkedTableId } from "./side-view";

describe("linkedTableId", () => {
  it("reads only this app's table links", () => {
    const origin = "https://app.example.com";
    expect(linkedTableId("/app/tables/abc123", origin)).toBe("abc123");
    expect(linkedTableId(`${origin}/app/tables/abc123/`, origin)).toBe("abc123");
    expect(linkedTableId("https://other.example.com/app/tables/abc123", origin)).toBeNull();
    expect(linkedTableId("/app/tables", origin)).toBeNull();
    expect(linkedTableId("/app/artifacts/abc123", origin)).toBeNull();
  });
});
