import { describe, expect, it } from "vitest";
import { voiceProviderOptions } from "./voice-provider-options";

const labels = {
  connected: (name: string) => `${name} (Connected)`,
  connect: (name: string) => `Connect ${name}`,
};
const entry = (id: string, name: string, builtin?: boolean) => ({
  id,
  name,
  description: "",
  transcribe: false,
  ...(builtin ? { builtin } : {}),
});

describe("voiceProviderOptions", () => {
  it("offers hosted providers as ones to connect while the built-in voice speaks", () => {
    const catalog = [entry("kokoro", "Kokoro", true), entry("elevenlabs", "ElevenLabs")];
    expect(voiceProviderOptions(catalog, [], labels)).toEqual([
      { value: "kokoro", label: "Kokoro" },
      { value: "elevenlabs", label: "Connect ElevenLabs" },
    ]);
    expect(voiceProviderOptions(catalog, [{ provider: "elevenlabs" }], labels)[1]?.label).toBe(
      "ElevenLabs (Connected)",
    );
  });

  it("keeps plain names when the install has no built-in voice", () => {
    expect(voiceProviderOptions([entry("elevenlabs", "ElevenLabs")], [], labels)[0]?.label).toBe(
      "ElevenLabs",
    );
  });
});
