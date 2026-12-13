import type { AdapterContext, FastDecisionProvider, FastDecisionRequest } from "@lares/adapter-kit";
import { DecisionProviderError } from "@lares/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { userTurnInstructions } from "../runs/assembly/run-instructions.prompt.js";
import { buildAgentMemoryPrompt } from "./memory-context.prompt.js";
import { memoryEntries } from "./memory-index.js";
import { LOCAL_MEMORY_BYTES, selectTurnMemory } from "./memory-selection.js";
import { LABELED_QUERIES, LARGE_MEMORY } from "./memory-selection.test-support.js";
import { editMemory } from "./memory-tools.js";

const context: AdapterContext = {
  operationId: "run-1",
  traceId: "run-1",
  spaceId: "space-1",
  userId: "user-1",
  botId: "bot-1",
  runId: "run-1",
  signal: new AbortController().signal,
};

const shownText = (documents: { content: string }[]) =>
  documents.map(({ content }) => content).join("\n");

/** Answers from the labels, so a test can tell the engine's choice from the word ranking. */
function labeledDecider(relevant: string[]): FastDecisionProvider & { calls: number } {
  const provider = {
    calls: 0,
    async decide(request: FastDecisionRequest) {
      provider.calls += 1;
      return {
        answers: Object.fromEntries(
          Object.entries(request.questions).map(([id, question]) => {
            const needed = relevant.some((label) => question.instructions.includes(label));
            return [
              id,
              {
                value: needed ? "needed" : "not_needed",
                probability: 0.9,
                abstain: false,
                predictionSet: [needed ? "needed" : "not_needed"],
                route: "auto" as const,
              },
            ];
          }),
        ),
      };
    },
  };
  return provider;
}

describe("selectTurnMemory", () => {
  it("shows memory whole while it fits the budget", async () => {
    const small = [{ scope: "bot" as const, path: "MEMORY.md", revision: 1, content: "a fact" }];
    const memory = await selectTurnMemory({
      documents: small,
      query: { text: "anything" },
      servedLocally: true,
      context,
    });
    expect(memory).toEqual({ documents: small, indexed: false });
  });

  it("shows a local model the standing and newest entries plus the ones the turn is about", async () => {
    const memory = await selectTurnMemory({
      documents: LARGE_MEMORY,
      query: { text: "Draft the invoice reminder for Blue Fern" },
      servedLocally: true,
      context,
    });
    const text = shownText(memory.documents);
    expect(memory.indexed).toBe(true);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(LOCAL_MEMORY_BYTES);
    expect(text).toContain("Blue Fern Studio pays late");
    expect(text).toContain("Blue Fern Studio's main contact is Omar");
    // Entries with an end hold whatever the turn is about.
    expect(text).toContain("route approvals to Priya");
    expect(text).toContain("Mia's school play");
    expect(text).not.toContain("Sam plays tennis");
    const rendered = buildAgentMemoryPrompt(memory.documents).text!;
    expect(rendered).toContain("recall_memory");
    expect(rendered).toMatch(
      /## Shared memory: MEMORY\.md \(revision 50, .*\d+ of 65 entries shown\)/,
    );
  });

  it("fills a hosted model's budget with the relevant entries first", async () => {
    const memory = await selectTurnMemory({
      documents: LARGE_MEMORY,
      query: { text: "Blue Fern invoice" },
      servedLocally: false,
      context,
    });
    // The fixture fits the hosted budget, so nothing is left out.
    expect(memory.indexed).toBe(false);
  });

  it("only retrieves from the documents the turn may read", async () => {
    // loadAgentMemory reads a member's private memory only in that member's private chat.
    const withoutPrivate = LARGE_MEMORY.filter(({ scope }) => scope !== "member");
    const memory = await selectTurnMemory({
      documents: withoutPrivate,
      query: { text: "Mia peanut allergy and the anniversary restaurant" },
      servedLocally: true,
      context,
    });
    const text = shownText(memory.documents);
    expect(text).not.toMatch(/Mia|Sakura|anniversary/);
    expect(memory.documents.every(({ scope }) => scope !== "member")).toBe(true);
  });

  it("lets the decision engine keep the entries the turn needs and drop the rest", async () => {
    const text = "Draft the invoice reminder for Blue Fern";
    const decider = labeledDecider(["Blue Fern Studio pays late", "Late invoices get"]);
    const without = await selectTurnMemory({
      documents: LARGE_MEMORY,
      query: { text },
      servedLocally: true,
      context,
    });
    const withEngine = await selectTurnMemory({
      documents: LARGE_MEMORY,
      query: { text },
      servedLocally: true,
      decisions: decider,
      context,
    });
    expect(decider.calls).toBe(1);
    expect(shownText(without.documents)).toContain("Maple Dental: appointment reminder");
    expect(shownText(withEngine.documents)).not.toContain("Maple Dental: appointment reminder");
    expect(shownText(withEngine.documents)).toContain("Blue Fern Studio pays late");
    expect(shownText(withEngine.documents)).toContain("Late invoices get");
  });

  it("sends the engine hidden text", async () => {
    const decide = vi.fn(async (request: FastDecisionRequest) => {
      expect(JSON.stringify(request)).not.toContain("Sam");
      return { answers: {} };
    });
    await selectTurnMemory({
      documents: LARGE_MEMORY,
      query: { text: "Sam's tennis" },
      servedLocally: true,
      decisions: { decide },
      context,
      hide: (text) => text.replaceAll("Sam", "[hidden]"),
    });
    expect(decide).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["fails", async () => Promise.reject(new DecisionProviderError("unavailable"))],
    ["abstains", async (request: FastDecisionRequest) => unsure(request)],
    ["misses the deadline", () => new Promise<never>(() => undefined)],
  ])("falls back to the word ranking when the engine %s", async (_, decide) => {
    const query = { text: "Draft the invoice reminder for Blue Fern" };
    const deadline = new AbortController();
    setTimeout(() => deadline.abort(new DOMException("late", "TimeoutError")), 10);
    const fallback = await selectTurnMemory({
      documents: LARGE_MEMORY,
      query,
      servedLocally: true,
      decisions: { decide },
      context: { ...context, signal: deadline.signal },
    });
    const ranked = await selectTurnMemory({
      documents: LARGE_MEMORY,
      query,
      servedLocally: true,
      context,
    });
    expect(fallback).toEqual(ranked);
  });

  it("keeps instructions the same while the shown entries change", async () => {
    const turn = async (text: string) => {
      const memory = await selectTurnMemory({
        documents: LARGE_MEMORY,
        query: { text },
        servedLocally: true,
        context,
      });
      return buildAgentMemoryPrompt(memory.documents).text;
    };
    const instructions = (memory: string | undefined) =>
      userTurnInstructions({
        botInstructions: "",
        groupContext: undefined,
        messagingContext: undefined,
        redactedMemoryContext: memory,
        redactedScratchpadContext: undefined,
        currentTurnDataInPrompt: true,
        hasHistoricalContext: false,
        computerInstruction: "",
        pageBrowserAllowed: false,
        workspaceInstruction: "",
        agentEnvironmentInstruction: undefined,
        botDirectory: undefined,
        pluginLine: undefined,
        agentSkillsLine: undefined,
        taughtSkillsLine: undefined,
        replyGuidance: "",
      }).join("\n");
    const first = await turn("Schedule my tennis this weekend");
    const second = await turn("Prepare the Sunrise Hotels invoice");
    expect(first).not.toBe(second);
    expect(instructions(first)).toBe(instructions(second));
  });

  it("finds a good share of the labeled entries", async () => {
    let found = 0;
    let wanted = 0;
    for (const query of LABELED_QUERIES) {
      const memory = await selectTurnMemory({
        documents: LARGE_MEMORY,
        query: { text: query.text },
        servedLocally: true,
        context,
      });
      const text = shownText(memory.documents);
      wanted += query.relevant.length;
      found += query.relevant.filter((label) => text.includes(label)).length;
    }
    expect(found / wanted).toBeGreaterThan(0.6);
  });
});

describe("remember on entries the turn did not show", () => {
  it("replaces and removes the quoted entry and leaves every other entry as it was", async () => {
    const memory = await selectTurnMemory({
      documents: LARGE_MEMORY,
      query: { text: "Schedule my tennis this weekend" },
      servedLocally: true,
      context,
    });
    const unseen = "Sunrise Hotels pays in USD; convert at the invoice date rate";
    expect(shownText(memory.documents)).not.toContain(unseen);
    const shared = LARGE_MEMORY.find(({ scope }) => scope === "user")!.content;
    const replaced = editMemory(
      shared,
      [{ action: "replace", old_text: unseen, content: "Sunrise Hotels pays in EUR" }],
      Number.MAX_SAFE_INTEGER,
    );
    expect("content" in replaced && replaced.content).toBe(
      shared.replace(/Sunrise Hotels pays in USD[^\n]*/, "Sunrise Hotels pays in EUR"),
    );
    const removed = editMemory(
      shared,
      [{ action: "remove", old_text: "Northwind prefers calls" }],
      Number.MAX_SAFE_INTEGER,
    );
    expect(
      "content" in removed && memoryEntries([{ ...LARGE_MEMORY[2]!, content: removed.content }]),
    ).toHaveLength(memoryEntries([LARGE_MEMORY[2]!]).length - 1);
  });

  it("refuses a quote that matches more than one entry instead of guessing", () => {
    const shared = LARGE_MEMORY.find(({ scope }) => scope === "user")!.content;
    const edit = editMemory(
      shared,
      [{ action: "remove", old_text: "Blue Fern Studio" }],
      Number.MAX_SAFE_INTEGER,
    );
    expect("error" in edit && edit.error).toMatch(/more than one entry/);
  });
});

function unsure(request: FastDecisionRequest) {
  return {
    answers: Object.fromEntries(
      Object.keys(request.questions).map((id) => [
        id,
        {
          value: "not_needed",
          probability: 0.5,
          abstain: true,
          predictionSet: ["needed", "not_needed"],
          route: "review" as const,
        },
      ]),
    ),
  };
}
