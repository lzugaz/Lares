import { describe, expect, it } from "vitest";
import { routineRunInstruction } from "./routine-run.prompt.js";

describe("routineRunInstruction", () => {
  it("names contact_owner for urgent finds only when the run is offered it", () => {
    expect(routineRunInstruction("Sweep", false)).not.toContain("contact_owner");
    expect(routineRunInstruction("Sweep", true, false, true)).toContain("call contact_owner once");
  });
});
