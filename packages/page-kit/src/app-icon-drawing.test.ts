import { describe, expect, it } from "vitest";
import { pageIconDrawing } from "./app-icon-drawing.js";
import { PAGE_ICON_GROUPS } from "./icon-names.js";
import { pageIconComponent } from "./kit/icon.js";

describe("page icon drawings on a server", () => {
  it("draws every page icon as pages themselves do", async () => {
    for (const name of Object.values(PAGE_ICON_GROUPS).flat()) {
      expect(await pageIconDrawing(name), name).toBe(pageIconComponent(name));
    }
  });
});
