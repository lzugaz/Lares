import { describe, expect, it, vi } from "vitest";
import { aiRecipient } from "../../../models/ai-consent.js";
import { listVoiceCatalog } from "../../../voice/voice-factory.js";
import { voiceProviders } from "../../../voice/voice-providers.js";
import { KokoroVoiceProvider, kokoroSpeechUrl, kokoroVoice } from "./kokoro-voice.js";

const ctx = {
  operationId: "voice",
  traceId: "voice",
  spaceId: "w",
  userId: "u",
  signal: new AbortController().signal,
};

const mp3 = () =>
  new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mpeg" } });

describe("Kokoro voice", () => {
  it("speaks through the local server's speech route with the kokoro model and no key", async () => {
    const fetchMock = vi.fn(async () => mp3());
    const provider = new KokoroVoiceProvider({
      baseUrl: "http://127.0.0.1:8880/v1",
      fetch: fetchMock as unknown as typeof fetch,
    });
    const clip = await provider.synthesize(
      { text: "Hello", voiceId: "af_heart", apiKey: "ignored" },
      ctx,
    );
    expect(clip.mimeType).toBe("audio/mpeg");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toBe("http://127.0.0.1:8880/v1/audio/speech");
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: "kokoro",
      voice: "af_heart",
      input: "Hello",
      lang_code: "a",
    });
    expect(new Headers(init.headers).get("authorization")).toBeNull();
  });

  it("lists the server's voices with af_heart first", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ voices: ["af_bella", "af_heart", "bm_george"] }),
    );
    const provider = new KokoroVoiceProvider({
      baseUrl: "http://127.0.0.1:8880/v1",
      fetch: fetchMock as unknown as typeof fetch,
    });
    const voices = await provider.listVoices("", ctx);
    expect(voices.map((voice) => voice.id)).toEqual(["af_heart", "af_bella", "bm_george"]);
  });

  it("speaks only: it does not transcribe", () => {
    const provider = new KokoroVoiceProvider({ baseUrl: "http://127.0.0.1:8880/v1" });
    expect(provider.describe().capabilities.transcribe).toBe(false);
    expect("transcribe" in provider).toBe(false);
  });

  it("is off, and refuses to speak, when the install runs no Kokoro server", async () => {
    const provider = new KokoroVoiceProvider();
    await expect(provider.verify("", ctx)).resolves.toMatchObject({ ok: false });
    await expect(
      provider.synthesize({ text: "x", voiceId: "af_heart", apiKey: "" }, ctx),
    ).rejects.toThrow(/not set up/);
    expect(kokoroSpeechUrl({})).toBeUndefined();
    expect(kokoroSpeechUrl({ RAKAZO_LOCAL_SPEECH_URL: " http://kokoro:8880/v1 " })).toBe(
      "http://kokoro:8880/v1",
    );
  });

  it("is the first, built-in, keyless entry of the catalog once a server is configured", () => {
    vi.stubEnv("RAKAZO_LOCAL_SPEECH_URL", "http://kokoro:8880/v1");
    const catalog = listVoiceCatalog();
    expect(catalog[0]).toMatchObject({ id: "kokoro", keyless: true, builtin: true });
    expect(catalog.filter((entry) => entry.builtin)).toHaveLength(1);
    expect(Object.keys(voiceProviders)[0]).toBe("kokoro");
    vi.unstubAllEnvs();
    vi.stubEnv("RAKAZO_LOCAL_SPEECH_URL", "");
    expect(listVoiceCatalog().some((entry) => entry.id === "kokoro")).toBe(false);
    expect(kokoroVoice.catalog.transcribe).toBe(false);
    vi.unstubAllEnvs();
  });

  it("needs no data-sharing consent, because nothing leaves the server", () => {
    expect(aiRecipient({ provider: "kokoro", use: "voice" })).toBeNull();
  });
});
