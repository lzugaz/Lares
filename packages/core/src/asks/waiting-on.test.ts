import { describe, expect, it } from "vitest";
import { waitingOnYou } from "./waiting-on.js";

const ask = (extra: object) => ({
  runId: "r",
  blocks: [{ kind: "ask", status: "pending", ...extra }],
});

describe("waitingOnYou", () => {
  const paused = [{ id: "r", status: "waiting_input", userId: "me" }];

  it("tells an approval from a question, and a takeover", () => {
    const approval = [ask({ approvalEffectId: "e" })];
    expect(waitingOnYou({ activeRuns: paused, messages: approval }, "me")).toBe("approval");
    expect(waitingOnYou({ activeRuns: paused, messages: [ask({})] }, "me")).toBe("answer");
    expect(
      waitingOnYou({ activeRuns: [{ id: "r", status: "waiting_takeover" }], messages: [] }, "me"),
    ).toBe("takeover");
  });

  it("says nothing about another person's card", () => {
    expect(waitingOnYou({ activeRuns: paused, messages: [ask({})] }, "them")).toBeNull();
  });
});
