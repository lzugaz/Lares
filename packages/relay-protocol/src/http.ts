/** A `fetch` answered over one stream of the channel, shaped like the platform's Response. */
import type { Stream } from "./channel.js";

export interface RequestHead {
  method: string;
  path: string;
  headers: Record<string, string>;
}
export interface ResponseHead {
  status: number;
  headers: Record<string, string>;
}

const encoder = new TextEncoder();

async function readAll(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
  }
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function abortError() {
  return Object.assign(new Error("Aborted"), { name: "AbortError" });
}

export async function fetchOverStream(
  stream: Stream,
  url: URL,
  init: RequestInit = {},
): Promise<Response> {
  const signal = init.signal ?? undefined;
  const abort = () => stream.reset();
  if (signal?.aborted) {
    abort();
    throw abortError();
  }
  signal?.addEventListener("abort", abort, { once: true });
  stream.onClose(() => signal?.removeEventListener("abort", abort));

  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((value, key) => {
    headers[key] = value;
  });
  const head: RequestHead = {
    method: (init.method ?? "GET").toUpperCase(),
    path: `${url.pathname}${url.search}`,
    headers,
  };
  let answer: ResponseHead;
  try {
    stream.sendHead(head);
    const { body } = init;
    if (typeof body === "string" || body instanceof Uint8Array) {
      // Not awaited: the computer may answer before it has taken the whole body.
      void stream
        .write(typeof body === "string" ? encoder.encode(body) : body)
        .then(() => stream.end())
        .catch(() => stream.reset());
    } else if (body == null) stream.end();
    else throw new Error("Unsupported request body");
    answer = (await stream.head()) as ResponseHead;
  } catch (error) {
    stream.reset();
    if (signal?.aborted) throw abortError();
    // What a dropped network looks like to the app, so its offline handling applies.
    throw new TypeError("Network request failed", { cause: error });
  }

  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = await stream.read();
        if (chunk) controller.enqueue(chunk);
        else {
          controller.close();
          // Ends our side too, if the answer came before the request was fully sent.
          stream.end();
        }
      } catch (error) {
        controller.error(
          signal?.aborted
            ? abortError()
            : new TypeError("Network request failed", { cause: error }),
        );
      }
    },
    cancel() {
      stream.reset();
    },
  });
  const bytes = () => readAll(body);
  const text = async () => new TextDecoder().decode(await bytes());
  return {
    status: answer.status,
    statusText: "",
    ok: answer.status >= 200 && answer.status < 300,
    redirected: false,
    url: url.href,
    headers: new Headers(answer.headers),
    body,
    text,
    json: async () => JSON.parse(await text()),
    arrayBuffer: async () => (await bytes()).buffer,
  } as unknown as Response;
}
