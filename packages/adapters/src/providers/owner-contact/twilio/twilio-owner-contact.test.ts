import { describe, expect, it } from "vitest";
import { TwilioOwnerContact } from "./twilio-owner-contact.js";

const credentials = {
  accountSid: `AC${"0".repeat(32)}`,
  authToken: "token-123",
  fromNumber: "+15550001111",
};

function recorder(status = 201) {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    return new Response("{}", { status });
  }) as unknown as typeof fetch;
  return { requests, fetchImpl };
}

describe("TwilioOwnerContact", () => {
  it("sends a text from the owner's number with basic auth", async () => {
    const { requests, fetchImpl } = recorder();
    await new TwilioOwnerContact(credentials, fetchImpl).sendText(
      "+15552223333",
      "Approve? & more",
      new AbortController().signal,
    );
    const [request] = requests;
    expect(request?.url).toBe(
      `https://api.twilio.com/2010-04-01/Accounts/${credentials.accountSid}/Messages.json`,
    );
    const form = new URLSearchParams(String(request?.init.body));
    expect(Object.fromEntries(form)).toEqual({
      To: "+15552223333",
      From: "+15550001111",
      Body: "Lares: Approve? & more",
    });
    expect(new Headers(request?.init.headers).get("Authorization")).toBe(
      `Basic ${Buffer.from(`${credentials.accountSid}:token-123`).toString("base64")}`,
    );
  });

  it("speaks an escaped message on a call", async () => {
    const { requests, fetchImpl } = recorder();
    await new TwilioOwnerContact(credentials, fetchImpl).placeCall(
      "+15552223333",
      "<b>Hi</b> & bye",
      new AbortController().signal,
      { from: "Scout" },
    );
    expect(requests[0]?.url).toMatch(/Calls\.json$/);
    const twiml = new URLSearchParams(String(requests[0]?.init.body)).get("Twiml");
    expect(twiml).toContain(
      "<Say>This is Lares, from Scout. &lt;b&gt;Hi&lt;/b&gt; &amp; bye</Say>",
    );
  });

  it("fails with the status only", async () => {
    const { fetchImpl } = recorder(401);
    await expect(
      new TwilioOwnerContact(credentials, fetchImpl).sendText(
        "+15552223333",
        "x",
        new AbortController().signal,
      ),
    ).rejects.toThrow("Phone provider returned HTTP 401");
  });
});
