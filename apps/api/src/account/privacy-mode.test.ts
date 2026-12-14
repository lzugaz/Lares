import { PrivacyModeError } from "@lares/core";
import { describe, expect, it } from "vitest";
import { assertEndpointAllowed, assertOnlineAllowed } from "./privacy-mode.js";

const accounts = (privacyMode: boolean) =>
  ({ user: { findUnique: async () => ({ privacyMode }) } }) as never;

describe("direct requests in privacy mode", () => {
  it("refuses something online as a client error with a stable code", async () => {
    const error = await assertOnlineAllowed(accounts(true), "u", "a hosted memory service").catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(PrivacyModeError);
    expect(error).toMatchObject({ kind: "BAD_REQUEST", code: "PRIVACY_MODE" });
  });

  it("allows a server on this computer or network and refuses a public one", async () => {
    await assertEndpointAllowed(
      accounts(true),
      "u",
      "http://localhost:8080/mcp",
      "a remote server",
    );
    await assertEndpointAllowed(accounts(true), "u", "http://192.168.0.5/mcp", "a remote server");
    await expect(
      assertEndpointAllowed(accounts(true), "u", "https://mcp.example.com/mcp", "a remote server"),
    ).rejects.toBeInstanceOf(PrivacyModeError);
  });

  it("changes nothing while the mode is off", async () => {
    await assertEndpointAllowed(accounts(false), "u", "https://mcp.example.com/mcp", "a server");
    await assertOnlineAllowed(accounts(false), "u", "an app");
  });
});
