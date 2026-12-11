import { describe, expect, it } from "vitest";
import { detectedDecisionEnv, layaVm, managesDecisionEngine } from "./decision-engine.js";

const answering = async () => new Response("{}");
const down = async () => Promise.reject(new Error("refused"));

describe("detectedDecisionEnv", () => {
  it("points the server at an engine that answers", async () => {
    expect(await detectedDecisionEnv(answering, new Map())).toEqual({
      LARES_DECISION_URL: "http://127.0.0.1:8123",
    });
  });

  it("sets nothing when none answers or `.env` already names one", async () => {
    expect(await detectedDecisionEnv(down, new Map())).toEqual({});
    expect(
      await detectedDecisionEnv(answering, new Map([["LARES_DECISION_URL", "http://x:1"]])),
    ).toEqual({});
  });
});

describe("managesDecisionEngine", () => {
  const GIB = 1024 ** 3;

  it("runs its own engine only when none is named or answering and memory allows", () => {
    expect(managesDecisionEngine(new Map(), {}, 16 * GIB)).toBe(true);
    expect(managesDecisionEngine(new Map(), {}, 8 * GIB)).toBe(false);
    expect(
      managesDecisionEngine(new Map([["LARES_DECISION_URL", "http://x:1"]]), {}, 32 * GIB),
    ).toBe(false);
    expect(managesDecisionEngine(new Map(), { LARES_DECISION_URL: "http://y:2" }, 32 * GIB)).toBe(
      false,
    );
  });

  it("names the published image after the app's version", () => {
    expect(layaVm("v1.2.3").image).toBe("ghcr.io/lzugaz/lares/laya:v1.2.3");
  });
});
