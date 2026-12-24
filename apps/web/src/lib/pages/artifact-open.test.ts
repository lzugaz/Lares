import { describe, expect, it } from "vitest";
import { dataUrlBlob } from "./artifact-open";

describe("dataUrlBlob", () => {
  it("reads a screenshot without fetching it, which the page's policy blocks", async () => {
    const blob = dataUrlBlob(`data:image/jpeg;base64,${btoa("\xff\xd8\xff")}`);
    expect(blob.type).toBe("image/jpeg");
    expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([0xff, 0xd8, 0xff]);
  });

  it("refuses anything else", () => {
    expect(() => dataUrlBlob("https://example.com/a.jpg")).toThrow();
  });
});
