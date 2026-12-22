import { describe, expect, it, vi } from "vitest";
import type { TelegramApiCall } from "./telegram-bot-api.js";
import { TelegramApiError, telegramBotApi } from "./telegram-bot-api.js";
import { pollTelegramBot } from "./telegram-polling.js";

/** A getUpdates that answers each queued step, then ends the poller. */
function fixture(steps: Array<unknown[] | TelegramApiError>) {
  const stop = new AbortController();
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  let offset: number | null = null;
  const api: TelegramApiCall = async (_token, method, params) => {
    calls.push({ method, params });
    if (method !== "getUpdates") return true;
    const step = steps.shift();
    if (!step) {
      stop.abort();
      return [];
    }
    if (step instanceof TelegramApiError) throw step;
    return step;
  };
  const options = {
    token: "fake-token",
    api,
    signal: stop.signal,
    read: async () => ({ offset }),
    commit: async (next: number) => {
      offset = next;
    },
    report: vi.fn(async () => undefined),
    wait: async () => undefined,
  };
  return {
    options,
    calls,
    offsets: () =>
      calls.filter((call) => call.method === "getUpdates").map((call) => call.params.offset),
  };
}

describe("Telegram long polling", () => {
  it("removes a webhook, then confirms an update only once it was handled", async () => {
    const { options, calls, offsets } = fixture([
      [{ update_id: 7 }, { update_id: 8 }],
      [{ update_id: 8 }],
    ]);
    const deliver = vi
      .fn<(update: unknown) => Promise<boolean>>()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    await pollTelegramBot({ ...options, deliver });
    expect(calls[0]).toEqual({
      method: "deleteWebhook",
      params: { drop_pending_updates: false },
    });
    // Update 8 failed, so it is asked for again.
    expect(offsets()).toEqual([undefined, 8, 9]);
    expect(deliver).toHaveBeenCalledTimes(3);
  });

  it("clears the webhook again on a conflict and reports one that persists", async () => {
    const conflict = new TelegramApiError(409);
    const { options, calls } = fixture([conflict, conflict, conflict]);
    await pollTelegramBot({ ...options, deliver: async () => true });
    expect(calls.filter((call) => call.method === "deleteWebhook")).toHaveLength(4);
    expect(options.report).toHaveBeenCalledWith("conflict");
  });

  it("stops for good when the token is refused", async () => {
    const { options, offsets } = fixture([new TelegramApiError(401), [{ update_id: 1 }]]);
    const deliver = vi.fn(async () => true);
    await pollTelegramBot({ ...options, deliver });
    expect(offsets()).toHaveLength(1);
    expect(options.report).toHaveBeenCalledWith("revoked");
    expect(deliver).not.toHaveBeenCalled();
  });

  it("waits as long as Telegram asks", async () => {
    const { options } = fixture([new TelegramApiError(429, 7_000)]);
    const wait = vi.fn(async () => undefined);
    await pollTelegramBot({ ...options, wait, deliver: async () => true });
    expect(wait).toHaveBeenCalledWith(7_000, options.signal);
  });

  it("keeps the token out of errors", async () => {
    const api = telegramBotApi(async (url) => {
      throw new TypeError(`failed to fetch ${String(url)}`);
    });
    const error = await api("123:secret", "getMe", {}, new AbortController().signal).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(TelegramApiError);
    expect(JSON.stringify([String(error), (error as Error).cause])).not.toContain("secret");
  });
});
