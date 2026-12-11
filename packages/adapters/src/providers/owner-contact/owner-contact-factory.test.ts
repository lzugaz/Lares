import { describe, expect, it } from "vitest";
import { createOwnerContactProvider } from "./owner-contact-factory.js";

const credentials = { server: "https://ntfy.example.test", topic: "lares-abc234", token: "tk_x" };

describe("createOwnerContactProvider", () => {
  it("builds the ntfy and Twilio providers by id", async () => {
    expect((await createOwnerContactProvider("ntfy", credentials)).describe().id).toBe("ntfy");
    const twilio = await createOwnerContactProvider("twilio", {
      accountSid: "AC",
      authToken: "t",
      fromNumber: "+15550001111",
    });
    expect(twilio.describe().id).toBe("twilio");
  });
});
