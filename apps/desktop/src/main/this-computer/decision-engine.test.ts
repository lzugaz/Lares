import { describe, expect, it } from "vitest";
import { detectedDecisionEnv } from "./decision-engine.js";

const answering = async () => new Response("{}");
const down = async () => Promise.reject(new Error("refused"));

describe("detectedDecisionEnv", () => {
  it("points the server at an engine that answers", async () => {
    expect(await detectedDecisionEnv(answering, new Map())).toEqual({
      RAKAZO_DECISION_URL: "http://127.0.0.1:8123",
    });
  });

  it("sets nothing when none answers or `.env` already names one", async () => {
    expect(await detectedDecisionEnv(down, new Map())).toEqual({});
    expect(
      await detectedDecisionEnv(answering, new Map([["RAKAZO_DECISION_URL", "http://x:1"]])),
    ).toEqual({});
  });
});
