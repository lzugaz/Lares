import { describe, expect, it } from "vitest";
import { usesBuiltInEngine } from "./local-transcription.js";

const GIB = 1024 ** 3;
const stack = { LARES_PREVIOUS_TRANSCRIPTION_URL: "http://whisper:8000/v1" };

describe("which transcriber runs", () => {
  it("keeps the previous server on a computer short of memory", () => {
    expect(usesBuiltInEngine(stack, 4 * GIB)).toBe(false);
    expect(usesBuiltInEngine(stack, 7.6 * GIB)).toBe(true);
    // With no server to fall back to, the API transcribes whatever the memory.
    expect(usesBuiltInEngine({}, 4 * GIB)).toBe(true);
  });

  it("does what the override says", () => {
    const force = (choice: string) => ({ ...stack, LARES_TRANSCRIPTION_ENGINE: choice });
    expect(usesBuiltInEngine(force("builtin"), 4 * GIB)).toBe(true);
    expect(usesBuiltInEngine(force("server"), 64 * GIB)).toBe(false);
  });
});
