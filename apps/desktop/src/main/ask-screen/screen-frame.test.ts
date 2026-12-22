import { describe, expect, it } from "vitest";
import type { CaptureSource, FrameCapturer } from "./screen-frame.js";
import { captureFrontWindow, pickFrontWindow } from "./screen-frame.js";

const picture = (empty = false) => ({
  isEmpty: () => empty,
  getSize: () => ({ width: 2560, height: 1440 }),
  resize: ({ width }: { width: number }) => ({ ...picture(empty), width }),
  toJPEG: () => Buffer.from("jpeg-bytes"),
});
const source = (
  id: string,
  name: string,
  empty = false,
): CaptureSource & { thumbnail: ReturnType<typeof picture> } => ({
  id,
  name,
  thumbnail: picture(empty),
});

function capturer(overrides: Partial<FrameCapturer> = {}): FrameCapturer {
  return {
    screenAccess: async () => "granted",
    sources: async (types) =>
      types[0] === "window"
        ? [source("window:1:0", "Lares"), source("window:2:0", "Quarterly numbers")]
        : [source("screen:0:0", "Entire screen")],
    ownNames: () => ["Lares"],
    ...overrides,
  };
}

describe("picking the front window", () => {
  it("skips this app's own windows, untitled windows and ones with no picture", () => {
    const windows = [
      source("window:1:0", "Lares"),
      source("window:2:0", "  "),
      source("window:3:0", "Blank", true),
      source("window:4:0", "Spreadsheet"),
    ];
    expect(pickFrontWindow(windows, ["Lares"])?.name).toBe("Spreadsheet");
    expect(pickFrontWindow([source("screen:0:0", "Entire screen")], [])).toBeUndefined();
  });
});

describe("capturing for the box", () => {
  it("sends the front window as a JPEG held only in the result", async () => {
    const result = await captureFrontWindow(capturer());
    expect(result).toMatchObject({ kind: "window", needsPermission: false });
    expect(result.image).toBe(
      `data:image/jpeg;base64,${Buffer.from("jpeg-bytes").toString("base64")}`,
    );
  });

  it("falls back to the whole screen when no window can be captured", async () => {
    const result = await captureFrontWindow(
      capturer({
        sources: async (types) =>
          types[0] === "window" ? [] : [source("screen:0:0", "Entire screen")],
      }),
    );
    expect(result).toMatchObject({ kind: "screen", needsPermission: false });
    expect(result.image).toMatch(/^data:image\/jpeg;base64,/);
  });

  it("opens without a picture, and says why, when macOS has not allowed screen recording", async () => {
    let asked = false;
    const result = await captureFrontWindow(
      capturer({
        screenAccess: async () => "needed",
        sources: async () => {
          asked = true;
          return [];
        },
      }),
    );
    expect(result).toEqual({ image: null, kind: "screen", needsPermission: true });
    expect(asked).toBe(false);
  });

  it("opens without a picture when the system refuses the capture", async () => {
    const result = await captureFrontWindow(
      capturer({
        sources: async () => {
          throw new Error("refused");
        },
      }),
    );
    expect(result).toEqual({ image: null, kind: "screen", needsPermission: false });
  });
});
