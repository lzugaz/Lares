import { describe, expect, it } from "vitest";
import { checkAccountHost } from "./account-host.js";
import { PUBLIC_RESOLVE } from "./account-test-support.js";

const resolveTo = (address: string) => async () => [{ address, family: 4 }];

describe("checkAccountHost", () => {
  it("pins a public server to the address it checked", async () => {
    await expect(
      checkAccountHost("IMAP.example.com", { allowPrivate: false, resolve: PUBLIC_RESOLVE }),
    ).resolves.toEqual({ address: "93.184.216.34", servername: "imap.example.com" });
  });

  it.each([
    ["mail.example.com", "10.0.0.5"],
    ["mail.example.com", "127.0.0.1"],
    ["127.0.0.1", "127.0.0.1"],
    ["localhost", "127.0.0.1"],
  ])("refuses %s resolving to %s unless the operator allows private hosts", async (host, ip) => {
    const resolve = resolveTo(ip);
    await expect(checkAccountHost(host, { allowPrivate: false, resolve })).rejects.toThrow(
      "private network",
    );
    await expect(checkAccountHost(host, { allowPrivate: true, resolve })).resolves.toMatchObject({
      address: ip,
    });
  });

  it("refuses metadata addresses even with private hosts allowed", async () => {
    await expect(
      checkAccountHost("mail.example.com", {
        allowPrivate: true,
        resolve: resolveTo("169.254.169.254"),
      }),
    ).rejects.toThrow("not allowed");
  });

  it.each(["", "imap.example.com:993", "user@imap.example.com", "https://imap.example.com"])(
    "refuses %j as a server name",
    async (host) => {
      await expect(
        checkAccountHost(host, { allowPrivate: false, resolve: PUBLIC_RESOLVE }),
      ).rejects.toThrow("server name");
    },
  );
});
