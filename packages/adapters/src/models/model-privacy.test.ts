import { PrivacyModeError } from "@lares/core";
import { describe, expect, it } from "vitest";
import { mainModelServedLocally } from "./main-model-locality.js";
import { assertModelAllowedInPrivacyMode } from "./model-privacy.js";

const accounts = (privacyMode: boolean) =>
  ({ user: { findUnique: async () => ({ privacyMode }) } }) as never;

describe("a model in privacy mode", () => {
  it("refuses a model hosted online and a custom endpoint on a public address", async () => {
    await expect(
      assertModelAllowedInPrivacyMode(accounts(true), "u", { provider: "openai" }),
    ).rejects.toBeInstanceOf(PrivacyModeError);
    await expect(
      assertModelAllowedInPrivacyMode(accounts(true), "u", {
        provider: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
      }),
    ).rejects.toThrow(/privacy mode/i);
  });

  it("allows the local provider and endpoints on this machine or network", async () => {
    await assertModelAllowedInPrivacyMode(accounts(true), "u", { provider: "local" });
    await assertModelAllowedInPrivacyMode(accounts(true), "u", {
      provider: "openai-compatible",
      baseUrl: "http://127.0.0.1:11434/v1",
    });
    await assertModelAllowedInPrivacyMode(accounts(true), "u", {
      provider: "openai-compatible",
      baseUrl: "http://192.168.1.20:8000/v1",
    });
  });

  it("leaves hosted models alone while the mode is off", async () => {
    await assertModelAllowedInPrivacyMode(accounts(false), "u", { provider: "openai" });
  });

  it("reads the deployment's default model as hosted unless it is the local provider", async () => {
    const deps = { prisma: {} as never, secretStore: {} as never };
    expect(await mainModelServedLocally(deps, "u", null, "anthropic")).toBe(false);
    expect(await mainModelServedLocally(deps, "u", null, "local")).toBe(true);
  });
});
