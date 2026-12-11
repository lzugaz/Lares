import type { AdapterContext, FastDecisionRequest } from "@rakazo/adapter-kit";
import { DecisionProviderError } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { decisionEngineReachable, decisionEngineUrl } from "./laya-config.js";
import { LayaDecisionProvider } from "./laya-decisions.js";

const context: AdapterContext = {
  operationId: "test",
  traceId: "trace",
  userId: "user",
  spaceId: "space",
  signal: new AbortController().signal,
};
const request: FastDecisionRequest = {
  state: { summary: "fake state" },
  questions: {
    pick: { type: "choice", instructions: "Pick", criteria: { a: "first", b: "second" } },
  },
};
const provider = (fetchMock: typeof fetch) =>
  new LayaDecisionProvider({
    baseUrl: new URL("http://127.0.0.1:8123"),
    timeoutMs: 1000,
    fetch: fetchMock,
  });
const reply = (answer: unknown) =>
  vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(JSON.stringify({ answers: { pick: answer } })));

describe("LayaDecisionProvider", () => {
  it("maps a calibrated answer", async () => {
    const fetchMock = reply({
      type: "choice",
      choice: "a",
      probabilities: { a: 0.8, b: 0.2 },
      prediction_set: ["a"],
      abstain: false,
      route: "auto",
    });
    const result = await provider(fetchMock).decide(request, context);
    expect(result.answers.pick).toEqual({
      value: "a",
      probability: 0.8,
      abstain: false,
      predictionSet: ["a"],
      route: "auto",
    });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("http://127.0.0.1:8123/v1/systemone");
  });

  it("sends an answer that cannot say it is unsure to review", async () => {
    const result = await provider(reply({ choice: "b", confidence: 0.99 })).decide(
      request,
      context,
    );
    expect(result.answers.pick).toMatchObject({ value: "b", route: "review", abstain: false });
  });

  it.each([
    ["a choice outside the criteria", reply({ choice: "zzz" }), "invalid_response"],
    [
      "a server error",
      vi.fn<typeof fetch>().mockResolvedValue(new Response("no", { status: 500 })),
      "unavailable",
    ],
    [
      "a refused connection",
      vi.fn<typeof fetch>().mockRejectedValue(new TypeError("refused")),
      "unavailable",
    ],
  ])("fails closed on %s", async (_name, fetchMock, kind) => {
    await expect(provider(fetchMock).decide(request, context)).rejects.toEqual(
      expect.objectContaining({ kind }),
    );
    await expect(provider(fetchMock).decide(request, context)).rejects.toBeInstanceOf(
      DecisionProviderError,
    );
  });
});

describe("decision engine configuration", () => {
  it("is off until a plain http address is set", () => {
    expect(decisionEngineUrl({})).toBeUndefined();
    expect(decisionEngineUrl({ RAKAZO_DECISION_URL: "http://user:pw@host:1" })).toBeUndefined();
    expect(decisionEngineUrl({ RAKAZO_DECISION_URL: "ftp://host" })).toBeUndefined();
    expect(decisionEngineUrl({ RAKAZO_DECISION_URL: "http://laya:8000" })?.href).toBe(
      "http://laya:8000/",
    );
  });

  it("reports reachable only when the health check answers", async () => {
    const env = { RAKAZO_DECISION_URL: "http://laya:8000" };
    expect(await decisionEngineReachable(env, async () => new Response("{}"))).toBe(true);
    expect(await decisionEngineReachable(env, async () => new Response("", { status: 503 }))).toBe(
      false,
    );
    expect(await decisionEngineReachable(env, async () => Promise.reject(new Error("down")))).toBe(
      false,
    );
    expect(await decisionEngineReachable({}, async () => new Response("{}"))).toBe(false);
  });
});
