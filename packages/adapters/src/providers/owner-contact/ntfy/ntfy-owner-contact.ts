import type {
  NtfyCredentials,
  OwnerContactOptions,
  OwnerContactProvider,
} from "@lares/adapter-kit";
import { cancelResponseBody, deadlineSignal } from "@lares/core";
import { createSafeRemoteFetch } from "../../../mcp/remote-mcp.js";

const TIMEOUT_MS = 15_000;

/**
 * Push notifications to the owner's phone through ntfy, the open-source service with free
 * iOS and Android apps. A topic is a shared name, not an account, so anyone who knows it can
 * read the messages: the topic is never logged or put in an error.
 */
export class NtfyOwnerContact implements OwnerContactProvider {
  /** `fetchImpl` is a test seam; by default only public servers are reachable. */
  constructor(
    private readonly credentials: NtfyCredentials,
    private readonly fetchImpl?: typeof fetch,
  ) {}

  describe() {
    return {
      id: "ntfy",
      contractVersion: "1",
      adapterVersion: "1",
      // ntfy cannot ring a phone; an urgent notification is the closest it comes.
      capabilities: { text: true, call: false },
    };
  }

  /** Ignores `to`: the owner's topic is already bound. */
  sendText(_to: string, body: string, signal: AbortSignal, options?: OwnerContactOptions) {
    return this.publish(body, { priority: "default", tags: "speech_balloon" }, signal, options);
  }

  /** Urgent priority, which can sound through Do Not Disturb if the owner allows it in the app. */
  placeCall(_to: string, message: string, signal: AbortSignal, options?: OwnerContactOptions) {
    return this.publish(
      message,
      { priority: "urgent", tags: "rotating_light,telephone_receiver" },
      signal,
      options,
    );
  }

  private async publish(
    message: string,
    { priority, tags }: { priority: string; tags: string },
    signal: AbortSignal,
    options?: OwnerContactOptions,
  ) {
    const { server, topic, token } = this.credentials;
    const headers: Record<string, string> = {
      "Content-Type": "text/plain; charset=utf-8",
      Title: headerText(options?.from ? `Lares (${options.from})` : "Lares"),
      Priority: priority,
      Tags: tags,
    };
    const click = webUrl(options?.clickUrl);
    if (click) headers.Click = click;
    if (token) headers.Authorization = `Bearer ${token}`;
    const safe = this.fetchImpl ? undefined : createSafeRemoteFetch();
    try {
      const response = await (this.fetchImpl ?? safe)!(`${server}/${encodeURIComponent(topic)}`, {
        method: "POST",
        headers,
        body: message,
        signal: deadlineSignal(TIMEOUT_MS, signal),
        redirect: "error",
      });
      cancelResponseBody(response);
      // Never the response text or the underlying error: either can quote the topic.
      if (!response.ok) throw new Error(`Push provider returned HTTP ${response.status}`);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Push provider returned")) throw error;
      throw new Error("Push provider could not be reached");
    } finally {
      await safe?.close();
    }
  }
}

/** HTTP header values are Latin-1; ntfy reads RFC 2047 words for anything else. */
function headerText(value: string) {
  const text = value.replace(/\p{Cc}+/gu, " ");
  return /^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text).toString("base64")}?=`;
}

function webUrl(value: string | undefined) {
  const url = value ? URL.parse(value) : null;
  return url && (url.protocol === "https:" || url.protocol === "http:") ? url.href : undefined;
}
