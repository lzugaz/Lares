import { describe, expect, it } from "vitest";
import { isCompactedSummaryText } from "./history-compaction.prompt.js";
import { expireToolResultNotice, toolResultRecoveryNotice } from "./tool-result-recovery.prompt.js";

// compat-shim(after v0.23.0): conversations saved before the rename carry the old wording.
describe("markers stored before the rename", () => {
  it("expires a recovery notice in either wording", () => {
    const current = expireToolResultNotice(`${toolResultRecoveryNotice("a")} rest`);
    const legacy = expireToolResultNotice(
      '[Rakazo shortened this result. Read it with read_tool_result, id "a".] rest',
    );
    expect(current).toContain("[Lares shortened this result.");
    expect(legacy).toBe(current);
  });

  it("recognises a compacted summary in either wording", () => {
    expect(
      isCompactedSummaryText("Lares-owned compacted context through message sequence 3."),
    ).toBe(true);
    expect(
      isCompactedSummaryText("Rakazo-owned compacted context through message sequence 3."),
    ).toBe(true);
  });
});
