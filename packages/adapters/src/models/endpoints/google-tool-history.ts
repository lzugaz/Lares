import type { Api, Model, SimpleStreamOptions } from "@earendil-works/pi-ai";
import { isRecord } from "@lares/core";

// Google's documented marker for function calls whose original signature is unavailable:
// https://ai.google.dev/gemini-api/docs/generate-content/thought-signatures#faqs
const SKIP_THOUGHT_SIGNATURE = "skip_thought_signature_validator";

const servedByGoogle = (baseUrl: string) =>
  URL.parse(baseUrl)?.hostname.endsWith(".googleapis.com") === true;

/**
 * Gemini rejects a request when the first function call of a model step has no thought
 * signature. Pi replays a signature only for calls the same provider, API and model made,
 * and only when it is valid base64, so transferred history (another model, a backup model,
 * a restored turn on a different API) and any call whose signature was lost reach the wire
 * unsigned. Real signatures are kept; only the first unsigned call of a step is marked.
 * Later calls in a parallel batch legitimately carry no signature and stay as they are.
 */
export function withGoogleToolHistory(
  model: Model<Api>,
  options: SimpleStreamOptions,
): SimpleStreamOptions {
  if (!/gemini/i.test(model.id)) return options;
  const compatible = model.api === "openai-completions" && servedByGoogle(model.baseUrl);
  if (!compatible && model.api !== "google-generative-ai" && model.api !== "google-vertex")
    return options;
  return {
    ...options,
    async onPayload(payload, requestedModel) {
      if (isRecord(payload) && Array.isArray(payload.contents)) {
        for (const content of payload.contents) {
          if (!isRecord(content) || content.role !== "model" || !Array.isArray(content.parts))
            continue;
          const firstCall = content.parts.find(
            (part): part is Record<string, unknown> =>
              isRecord(part) && isRecord(part.functionCall),
          );
          if (firstCall && !firstCall.thoughtSignature)
            firstCall.thoughtSignature = SKIP_THOUGHT_SIGNATURE;
        }
      }
      // Pi drops the signatures of Google's OpenAI-compatible endpoint, so no call has one.
      if (compatible && isRecord(payload) && Array.isArray(payload.messages)) {
        for (const message of payload.messages) {
          const calls = isRecord(message) ? message.tool_calls : undefined;
          const firstCall = Array.isArray(calls) ? calls[0] : undefined;
          if (isRecord(firstCall) && !firstCall.extra_content)
            firstCall.extra_content = { google: { thought_signature: SKIP_THOUGHT_SIGNATURE } };
        }
      }
      const replacement = await options.onPayload?.(payload, requestedModel);
      return replacement === undefined ? payload : replacement;
    },
  };
}
