import { describe, expect, it } from "vitest";
import { isConsequentialLabel } from "./consequential-label.js";

describe("isConsequentialLabel", () => {
  it.each([
    "Send",
    "Send now",
    "Don’t Save",
    "Place your order",
    "Löschen",
    "發佈",
    "メールを送信",
  ])("asks for %s", (label) => expect(isConsequentialLabel(label)).toBe(true));
  it.each(["Bold", "Sender", "Postcards", "Payload", "Next page", ""])(
    "leaves %s to the judge",
    (label) => expect(isConsequentialLabel(label)).toBe(false),
  );
});
