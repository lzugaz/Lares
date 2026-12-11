import { describe, expect, it } from "vitest";
import { NtfyOwnerContact } from "./ntfy-owner-contact.js";

const credentials = { server: "https://ntfy.example.test", topic: "lares-abc234", token: "tk_x" };

function recorder(status = 200) {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    return new Response("{}", { status });
  }) as unknown as typeof fetch;
  return { requests, fetchImpl };
}

const signal = new AbortController().signal;

describe("NtfyOwnerContact", () => {
  it("posts a text to the topic with a bearer token and a click link", async () => {
    const { requests, fetchImpl } = recorder();
    await new NtfyOwnerContact(credentials, fetchImpl).sendText("", "Approve?", signal, {
      from: "Scout",
      clickUrl: "https://lares.example.test/t/1",
    });
    const [request] = requests;
    expect(request?.url).toBe("https://ntfy.example.test/lares-abc234");
    expect(request?.init.method).toBe("POST");
    expect(request?.init.body).toBe("Approve?");
    const headers = new Headers(request?.init.headers);
    expect(headers.get("Title")).toBe("Lares (Scout)");
    expect(headers.get("Priority")).toBe("default");
    expect(headers.get("Click")).toBe("https://lares.example.test/t/1");
    expect(headers.get("Authorization")).toBe("Bearer tk_x");
  });

  it("rings through as an urgent notification for a call", async () => {
    const { requests, fetchImpl } = recorder();
    const { token: _token, ...open } = credentials;
    await new NtfyOwnerContact(open, fetchImpl).placeCall("", "Call me", signal, {
      from: "Zoë",
      clickUrl: "javascript:alert(1)",
    });
    const headers = new Headers(requests[0]?.init.headers);
    expect(headers.get("Priority")).toBe("urgent");
    expect(headers.get("Title")).toBe(
      `=?UTF-8?B?${Buffer.from("Lares (Zoë)").toString("base64")}?=`,
    );
    expect(headers.has("Click")).toBe(false);
    expect(headers.has("Authorization")).toBe(false);
  });

  it("fails without quoting the topic", async () => {
    const { fetchImpl } = recorder(403);
    const error = await new NtfyOwnerContact(credentials, fetchImpl)
      .sendText("", "x", signal)
      .catch((e: Error) => e);
    expect((error as Error).message).toBe("Push provider returned HTTP 403");
    const failing = (async () => {
      throw new Error("connect refused https://ntfy.example.test/lares-abc234");
    }) as unknown as typeof fetch;
    const unreachable = await new NtfyOwnerContact(credentials, failing)
      .sendText("", "x", signal)
      .catch((e: Error) => e);
    expect((unreachable as Error).message).not.toContain("lares-abc234");
  });
});
