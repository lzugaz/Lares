import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import {
  screenShareFrames,
  screenShareKey,
  screenShareRefusal,
  screenShareTurn,
} from "./screen-share.js";

const local = {
  provider: "openai-compatible",
  id: "qwen2.5vl:7b",
  baseUrl: "http://localhost:11434/v1",
  acceptsImages: true,
};
const hosted = { ...local, baseUrl: "https://models.example.com/v1" };
const textOnly = { ...local, acceptsImages: false };
const scope = { userId: "user-1", threadId: "thread-1" };
const key = screenShareKey(scope.userId, scope.threadId);

afterEach(() => screenShareFrames.clear(key));

describe("screen share admission", () => {
  it("refuses a model that cannot take images", () => {
    expect(screenShareRefusal(textOnly, false)).toBe("no_vision");
  });

  it("refuses a hosted model in privacy mode but not a local one", () => {
    expect(screenShareRefusal(hosted, true)).toBe("privacy_hosted");
    expect(screenShareRefusal(local, true)).toBeUndefined();
    expect(screenShareRefusal(hosted, false)).toBeUndefined();
  });
});

describe("a turn while sharing", () => {
  it("carries the newest frames only for the sharer's own chat", () => {
    screenShareFrames.begin(key);
    screenShareFrames.add(key, Uint8Array.of(1));
    screenShareFrames.add(key, Uint8Array.of(2));
    const turn = screenShareTurn(scope, local, false);
    expect(turn?.images.map((image) => image.data[0])).toEqual([1, 2]);
    expect(turn?.note).toContain("sharing their screen");
    expect(screenShareTurn({ ...scope, userId: "someone-else" }, local, false)).toBeUndefined();
    expect(screenShareTurn({ ...scope, threadId: "other-chat" }, local, false)).toBeUndefined();
  });

  it("sends nothing to a model that is refused, or after the share stops", () => {
    screenShareFrames.begin(key);
    screenShareFrames.add(key, Uint8Array.of(1));
    expect(screenShareTurn(scope, textOnly, false)).toBeUndefined();
    expect(screenShareTurn(scope, hosted, true)).toBeUndefined();
    screenShareFrames.clear(key);
    expect(screenShareTurn(scope, local, false)).toBeUndefined();
  });
});

describe("frames are never stored", () => {
  it("keeps the frame code free of files and logs", () => {
    for (const file of [
      "../../../core/src/calls/screen-share-hold.ts",
      "../../../core/src/calls/screen-share-frames.ts",
      "./screen-share.ts",
      "../../../../apps/api/src/calls/screen-share.ts",
    ]) {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      expect(source, file).not.toMatch(/node:fs|writeFile|createWriteStream|getLogger|console\./);
      expect(source, file).not.toMatch(/prisma\.\w+\.(create|update|upsert)|artifacts?\.put/);
    }
  });
});
