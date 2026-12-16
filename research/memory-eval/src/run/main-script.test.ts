import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CONDITIONS, NEEDS } from "../memory/selectors.js";

const study = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dryRun = (...args: string[]) =>
  execFileSync("bash", [path.join(study, "main.sh"), "--dry-run", ...args], {
    encoding: "utf8",
  });

/** The conditions a stage line of the plan lists, e.g. "  A  Ollama only   full,recency,...". */
function stageConditions(plan: string, stage: string): string[] {
  const line = plan.split("\n").find((l) => l.startsWith(`  ${stage}  `));
  return (
    line
      ?.trim()
      .split(/\s{3,}/)[1]
      ?.split(",") ?? []
  );
}

describe("main.sh dry run", () => {
  const plan = dryRun("--answers");
  const [a, b, c, d] = ["A", "B", "C", "D"].map((stage) => stageConditions(plan, stage));

  it("covers every condition exactly once in stages A to C", () => {
    expect([...a!, ...b!, ...c!].sort()).toEqual([...CONDITIONS].sort());
  });

  it("starts one heavy server per stage", () => {
    for (const condition of a!)
      expect(NEEDS[condition as keyof typeof NEEDS]).not.toContain("rerank");
    for (const condition of a!)
      expect(NEEDS[condition as keyof typeof NEEDS]).not.toContain("decisions");
    for (const condition of b!) expect(NEEDS[condition as keyof typeof NEEDS]).toContain("rerank");
    for (const condition of c!) {
      expect(NEEDS[condition as keyof typeof NEEDS]).toContain("decisions");
      expect(NEEDS[condition as keyof typeof NEEDS]).not.toContain("rerank");
    }
  });

  it("includes the fusion conditions in stage C and in the smoke script", () => {
    expect(c).toEqual(expect.arrayContaining(["bm25-laya-fuse", "hybrid-laya-fuse"]));
    const smoke = readFileSync(path.join(study, "smoke.sh"), "utf8");
    expect(smoke).toMatch(/laya_conds="[^"]*bm25-laya-fuse[^"]*hybrid-laya-fuse/);
  });

  it("answers the plan's nine conditions, all of them known", () => {
    expect(d).toEqual([
      "full",
      "bm25",
      "hybrid",
      "hybrid-ce",
      "hybrid-llm",
      "bm25-laya",
      "hybrid-laya",
      "shipped",
      "shipped-laya",
    ]);
    for (const condition of d!) expect(CONDITIONS).toContain(condition);
  });

  it("uses the full test split, and prints a per-stage estimate", () => {
    expect(plan).toContain("Questions: 1225");
    expect(plan).toMatch(/estimate about 3h 1\dm \(7 conditions x 1\.35 s/);
    expect(plan).toContain("Total estimate");
  });

  it("skips stages and subsamples on request, and warns below the planned size", () => {
    const part = dryRun("--stages", "A,C", "--limit", "300");
    expect(part).toContain("Stages to run: A,C");
    expect(stageConditions(part, "B")).toEqual([]);
    expect(part).toContain("Questions: 300");
    expect(part).toContain("below the 470");
  });

  it("leaves out stage D unless asked", () => {
    expect(stageConditions(dryRun(), "D")).toEqual([]);
  });

  it("rejects unknown stages", () => {
    expect(() => dryRun("--stages", "E")).toThrow();
  });
});
