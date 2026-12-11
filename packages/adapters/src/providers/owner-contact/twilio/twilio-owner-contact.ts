import type {
  OwnerContactCredentials,
  OwnerContactOptions,
  OwnerContactProvider,
} from "@lares/adapter-kit";
import { cancelResponseBody, deadlineSignal } from "@lares/core";

const TIMEOUT_MS = 15_000;

/** Texts and calls through the owner's own Twilio account. */
export class TwilioOwnerContact implements OwnerContactProvider {
  constructor(
    private readonly credentials: OwnerContactCredentials,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  describe() {
    return {
      id: "twilio",
      contractVersion: "1",
      adapterVersion: "1",
      capabilities: { text: true, call: true },
    };
  }

  sendText(to: string, body: string, signal: AbortSignal, options?: OwnerContactOptions) {
    const sender = options?.from ? ` (${options.from})` : "";
    return this.post(
      "Messages.json",
      { To: to, From: this.credentials.fromNumber, Body: `Lares${sender}: ${body}` },
      signal,
    );
  }

  placeCall(to: string, message: string, signal: AbortSignal, options?: OwnerContactOptions) {
    const sender = options?.from ? `, from ${options.from}` : "";
    const spoken = `This is Lares${sender}. ${message}`;
    return this.post(
      "Calls.json",
      {
        To: to,
        From: this.credentials.fromNumber,
        Twiml: `<Response><Say>${escapeXml(spoken)}</Say><Pause length="1"/><Say>${escapeXml(spoken)}</Say></Response>`,
      },
      signal,
    );
  }

  private async post(path: string, form: Record<string, string>, signal: AbortSignal) {
    const { accountSid, authToken } = this.credentials;
    const response = await this.fetchImpl(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/${path}`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams(form).toString(),
        signal: deadlineSignal(TIMEOUT_MS, signal),
        redirect: "error",
      },
    );
    cancelResponseBody(response);
    // Never the response text: it can quote the number or the account.
    if (!response.ok) throw new Error(`Phone provider returned HTTP ${response.status}`);
  }
}

function escapeXml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}
