/** A Bot API refusal or failed request. Carries no request detail: the URL holds the bot token. */
export class TelegramApiError extends Error {
  override readonly name = "TelegramApiError";

  constructor(
    /** The HTTP status, or 0 when no answer arrived. */
    readonly status: number,
    readonly retryAfterMs?: number,
  ) {
    super(status ? `Telegram answered ${status}` : "Telegram could not be reached");
  }
}

export type TelegramApiCall = (
  token: string,
  method: "getMe" | "getUpdates" | "deleteWebhook",
  params: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<unknown>;

const API_ORIGIN = "https://api.telegram.org";

export function telegramBotApi(fetchImpl: typeof fetch = fetch): TelegramApiCall {
  return async (token, method, params, signal) => {
    let response: Response;
    let body: { ok?: unknown; result?: unknown; parameters?: { retry_after?: unknown } };
    try {
      response = await fetchImpl(`${API_ORIGIN}/bot${token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(params),
        redirect: "error",
        signal,
      });
      body = (await response.json()) as typeof body;
    } catch {
      // The underlying error can quote the URL, so it is dropped, not chained.
      throw new TelegramApiError(0);
    }
    if (response.ok && body.ok === true) return body.result;
    const retryAfter = body.parameters?.retry_after;
    throw new TelegramApiError(
      response.status,
      typeof retryAfter === "number" && retryAfter > 0 ? retryAfter * 1000 : undefined,
    );
  };
}
