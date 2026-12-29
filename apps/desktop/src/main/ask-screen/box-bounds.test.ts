import { describe, expect, it } from "vitest";
import { boxBounds } from "./box-bounds.js";

const area = { x: 0, y: 0, width: 1920, height: 1040 };
const pill = { x: 740, y: 960, width: 440, height: 56 };

describe("the box's size", () => {
  it("grows and shrinks on the same bottom edge, within limits", () => {
    expect(boxBounds(pill, 300.4, area)).toEqual({ ...pill, y: 716, height: 300 });
    expect(boxBounds(pill, 5_000, area)).toEqual({ ...pill, y: 456, height: 560 });
    expect(boxBounds(pill, 0, area)).toEqual(pill);
    // Dragged to the top, or on a short display, it never leaves the work area.
    expect(boxBounds({ ...pill, y: 20 }, 300, area)?.y).toBe(0);
    expect(boxBounds(pill, 560, { ...area, height: 480 })?.height).toBe(480);
  });

  it("ignores what is not a height", () => {
    for (const wanted of ["300", Number.NaN, Number.POSITIVE_INFINITY, null, undefined])
      expect(boxBounds(pill, wanted, area)).toBeNull();
  });
});
