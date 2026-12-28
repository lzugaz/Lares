import { afterEach, describe, expect, it } from "vitest";
import { resetI18nForTests } from "../i18n/i18n";
import { askActionLabel } from "./ask-action-label";

describe("askActionLabel", () => {
  afterEach(() => resetI18nForTests());

  it.each([
    ["allow", "created", "Create space"],
    ["deny", "created", "Create space"],
    ["allow", "cancelled", "Cancel"],
    ["deny", "cancelled", "Cancel"],
  ] as const)("prioritizes %s's %s outcome", (id, outcome, expected) => {
    expect(askActionLabel({ id, label: "Server label", outcome }, { approval: true })).toBe(
      expected,
    );
  });

  it.each([
    ["allow", "Approve"],
    ["deny", "Decline"],
    ["custom", "Server label"],
  ])("labels approval action %s", (id, expected) => {
    expect(askActionLabel({ id, label: "Server label" }, { approval: true })).toBe(expected);
  });

  it.each(["Allow in this space", "Allow for this chat"])(
    "labels the user's-computer allow from %s as covering the space",
    (label) => {
      expect(askActionLabel({ id: "allow", label }, { approval: true })).toBe(
        "Allow in this space",
      );
    },
  );

  it("labels the allow that applies the change itself as Apply now", () => {
    expect(askActionLabel({ id: "allow", label: "Apply now" }, { approval: true })).toBe(
      "Apply now",
    );
  });

  it.each(["allow", "always", "deny", "custom"])(
    "preserves the server label for non-approval action %s",
    (id) => {
      for (const outcome of [undefined, "created", "cancelled"] as const) {
        expect(askActionLabel({ id, label: "Server label", outcome }, { approval: false })).toBe(
          "Server label",
        );
      }
    },
  );

  it("uses the real mobile translator", () => {
    resetI18nForTests("de");
    expect(askActionLabel({ id: "deny", label: "Server label" }, { approval: true })).toBe(
      "Ablehnen",
    );
  });
});
