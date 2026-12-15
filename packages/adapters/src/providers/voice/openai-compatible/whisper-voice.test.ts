import { describe, expect, it, vi } from "vitest";
import { aiRecipient } from "../../../models/ai-consent.js";
import { isTranscribeOnlyVoice, listVoiceCatalog } from "../../../voice/voice-factory.js";
import {
  WHISPER_MODEL,
  WhisperVoiceProvider,
  whisperTranscriptionUrl,
  whisperVoice,
} from "./whisper-voice.js";

const ctx = {
  operationId: "voice",
  traceId: "voice",
  spaceId: "w",
  userId: "u",
  signal: new AbortController().signal,
};

describe("Whisper voice", () => {
  it("posts the OpenAI transcription form to the local server with no key", async () => {
    const fetchMock = vi.fn(async () => Response.json({ text: " hello there " }));
    const provider = new WhisperVoiceProvider({
      baseUrl: "http://whisper:8000/v1",
      fetch: fetchMock as unknown as typeof fetch,
    });
    const result = await provider.transcribe(
      {
        apiKey: "ignored",
        audio: Uint8Array.from([1, 2, 3]),
        mimeType: "audio/webm",
        language: "pt-BR",
      },
      ctx,
    );
    expect(result.text).toBe("hello there");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toBe("http://whisper:8000/v1/audio/transcriptions");
    expect(init.method).toBe("POST");
    const form = init.body as FormData;
    expect(form.get("model")).toBe(WHISPER_MODEL);
    expect(form.get("response_format")).toBe("json");
    expect(form.get("language")).toBe("pt");
    expect((form.get("file") as File).size).toBe(3);
    expect(new Headers(init.headers).get("authorization")).toBeNull();
  });

  it("downloads the model once when the server lacks it, then transcribes again", async () => {
    const notInstalled = () =>
      Response.json({ detail: "Model 'x' is not installed locally." }, { status: 404 });
    let installed = false;
    const calls: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith(`/models/${WHISPER_MODEL}`)) {
        await Promise.resolve();
        installed = true;
        return new Response(null, { status: 201 });
      }
      return installed ? Response.json({ text: "hi" }) : notInstalled();
    });
    const provider = new WhisperVoiceProvider({
      baseUrl: "http://whisper:8000/v1",
      fetch: fetchMock as unknown as typeof fetch,
    });
    const request = { apiKey: "", audio: Uint8Array.from([1]), mimeType: "audio/webm" };
    const results = await Promise.all([
      provider.transcribe(request, ctx),
      provider.transcribe(request, ctx),
    ]);
    expect(results.map((result) => result.text)).toEqual(["hi", "hi"]);
    expect(calls.filter((call) => call.startsWith("POST") && call.includes("/models/"))).toEqual([
      `POST http://whisper:8000/v1/models/${WHISPER_MODEL}`,
    ]);
    expect(calls.filter((call) => call.endsWith("/audio/transcriptions"))).toHaveLength(4);
  });

  it("does not download for any other refusal", async () => {
    const fetchMock = vi.fn(async () => Response.json({ error: "no" }, { status: 404 }));
    const provider = new WhisperVoiceProvider({
      baseUrl: "http://whisper:8000/v1",
      fetch: fetchMock as unknown as typeof fetch,
    });
    await expect(
      provider.transcribe({ apiKey: "", audio: Uint8Array.from([1]), mimeType: "audio/webm" }, ctx),
    ).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("is off, and refuses to transcribe, when the install runs no Whisper server", async () => {
    const provider = new WhisperVoiceProvider();
    await expect(provider.verify("", ctx)).resolves.toMatchObject({ ok: false });
    await expect(
      provider.transcribe({ apiKey: "", audio: new Uint8Array(1), mimeType: "audio/webm" }, ctx),
    ).rejects.toThrow(/not set up/);
    expect(whisperTranscriptionUrl({})).toBeUndefined();
    expect(whisperTranscriptionUrl({ LARES_LOCAL_TRANSCRIPTION_URL: " http://w:8000/v1 " })).toBe(
      "http://w:8000/v1",
    );
  });

  it("is never offered as a voice, and marks the providers it covers for", () => {
    vi.stubEnv("LARES_LOCAL_SPEECH_URL", "http://kokoro:8880/v1");
    vi.stubEnv("LARES_LOCAL_TRANSCRIPTION_URL", "http://whisper:8000/v1");
    const catalog = listVoiceCatalog({ allowPrivateEndpoint: true });
    expect(catalog.some((entry) => entry.id === "whisper")).toBe(false);
    expect(catalog.find((entry) => entry.id === "kokoro")?.localTranscription).toBe(true);
    expect(catalog.find((entry) => entry.id === "elevenlabs")?.localTranscription).toBeUndefined();
    vi.stubEnv("LARES_LOCAL_TRANSCRIPTION_URL", "");
    expect(
      listVoiceCatalog().find((entry) => entry.id === "kokoro")?.localTranscription,
    ).toBeUndefined();
    vi.unstubAllEnvs();
    expect(isTranscribeOnlyVoice("whisper")).toBe(true);
    expect(isTranscribeOnlyVoice("kokoro")).toBe(false);
    expect(whisperVoice.catalog).toMatchObject({ keyless: true, transcribe: true });
  });

  it("needs no data-sharing consent, because nothing leaves the server", () => {
    expect(aiRecipient({ provider: "whisper", use: "voice" })).toBeNull();
  });
});
