import { expect, it } from "vitest";
import { askDetailParts } from "./long-detail.js";

it("folds away only what follows a reason that leads the detail", () => {
  expect(askDetailParts({ detail: "Shares it.\ncommand: curl", reason: "Shares it." })).toEqual({
    reason: "Shares it.",
    technical: "command: curl",
  });
  // A reason that does not match must never hide what the card holds.
  expect(askDetailParts({ detail: "command: curl", reason: "Something else." })).toEqual({
    technical: "command: curl",
  });
});
