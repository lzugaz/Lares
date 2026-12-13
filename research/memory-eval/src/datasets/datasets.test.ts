import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildCorpus } from "../memory/corpus.js";
import { loadLocomo, locomoDate } from "./locomo.js";
import { chunkText, loadLongMemEval } from "./longmemeval.js";
import { loadSynthetic } from "./synthetic.js";

const dir = mkdtempSync(path.join(tmpdir(), "memory-eval-"));
afterAll(() => rmSync(dir, { recursive: true }));

// Shaped like the public releases, with made-up content.
const LOCOMO = [
  {
    sample_id: "conv-x",
    conversation: {
      speaker_a: "Ana",
      speaker_b: "Ben",
      session_1_date_time: "1:56 pm on 8 May, 2023",
      session_1: [
        { speaker: "Ana", dia_id: "D1:1", text: "I adopted a cat named Miso." },
        {
          speaker: "Ben",
          dia_id: "D1:2",
          text: "## Nice!\nLook",
          blip_caption: "a photo of a dog",
        },
      ],
      session_2_date_time: "9:00 am on 12 June, 2023",
      session_2: [{ speaker: "Ana", dia_id: "D2:1", text: "Miso hates the vet." }],
    },
    observation: {
      session_1_observation: { Ana: [["Ana adopted a cat named Miso.", "D1:1"]], Ben: [] },
      session_2_observation: { Ana: [["Ana's cat dislikes vet visits.", ["D2:1", "D1:1"]]] },
    },
    qa: [
      { question: "What is Ana's cat called?", answer: "Miso", evidence: ["D1:1"], category: 4 },
      {
        question: "What did Ben say about his car?",
        adversarial_answer: "x",
        evidence: [],
        category: 5,
      },
    ],
  },
];

const LONGMEMEVAL = [
  {
    question_id: "q1",
    question_type: "single-session-user",
    question: "Which city did I move to?",
    answer: "Lisbon",
    question_date: "2023/06/01 (Thu) 10:00",
    haystack_session_ids: ["s-a", "s-b"],
    haystack_dates: ["2023/05/20 (Sat) 02:21", "2023/05/21 (Sun) 09:00"],
    haystack_sessions: [
      [
        { role: "user", content: "I just moved to Lisbon!", has_answer: true },
        { role: "assistant", content: `${"Great choice. ".repeat(60)}Enjoy.` },
      ],
      [{ role: "user", content: "What's a good pasta recipe?" }],
    ],
    answer_session_ids: ["s-a"],
  },
  {
    question_id: "q2_abs",
    question_type: "single-session-user",
    question: "Which city did I move to in 2019?",
    answer: "You did not mention it.",
    question_date: "2023/06/01 (Thu) 10:00",
    haystack_session_ids: ["s-a"],
    haystack_dates: ["2023/05/20 (Sat) 02:21"],
    haystack_sessions: [[{ role: "user", content: "Hi" }]],
    answer_session_ids: [],
  },
];

describe("LoCoMo", () => {
  const file = path.join(dir, "locomo.json");
  writeFileSync(file, JSON.stringify(LOCOMO));

  it("parses its dates", () => {
    expect(locomoDate("1:56 pm on 8 May, 2023")).toBe("2023-05-08");
    expect(locomoDate("10:04 am on 19 January, 2024")).toBe("2024-01-19");
  });

  it("turns observations into dated entries that carry the turns they cite", () => {
    const items = loadLocomo(file, "observations", { includeAdversarial: false });
    expect(items).toHaveLength(1);
    const [item] = items;
    expect(item).toMatchObject({
      group: "conv-x",
      category: "single-hop",
      answer: "Miso",
      evidence: ["D1:1"],
    });
    expect(item!.corpus.items.map((entry) => [entry.line, entry.sources])).toEqual([
      ["Ana adopted a cat named Miso. (saved 2023-05-08)", ["D1:1"]],
      ["Ana's cat dislikes vet visits. (saved 2023-06-12)", ["D2:1", "D1:1"]],
    ]);
  });

  it("keeps each turn one line and includes adversarial questions only when asked", () => {
    const items = loadLocomo(file, "turns", { includeAdversarial: true });
    expect(items).toHaveLength(2);
    expect(items[1]).toMatchObject({ abstention: true, category: "adversarial" });
    const corpus = buildCorpus(items[0]!.corpus);
    expect(corpus.entries).toHaveLength(3);
    expect(corpus.entries[1]!.text).toBe(
      "Ben: ## Nice! Look [shares a photo: a photo of a dog] (saved 2023-05-08)",
    );
    expect(corpus.entries[1]!.savedOn).toBe("2023-05-08");
    expect(corpus.itemOf(corpus.entries[2]!).sources).toEqual(["D2:1"]);
  });
});

describe("LongMemEval", () => {
  const file = path.join(dir, "lme.json");
  writeFileSync(file, JSON.stringify(LONGMEMEVAL));

  it("splits long turns and keeps turn and session evidence on every piece", () => {
    const [item, abstention] = loadLongMemEval(file);
    expect(item!.evidence).toEqual(["s-a:0"]);
    expect(item!.questionDate).toBe("2023-06-01");
    const pieces = item!.corpus.items.filter((entry) => entry.sources[0] === "s-a:1");
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.every((entry) => entry.line.length <= 600 + 40)).toBe(true);
    expect(pieces.every((entry) => entry.sources[1] === "s-a")).toBe(true);
    expect(buildCorpus(item!.corpus).entries).toHaveLength(item!.corpus.items.length);
    expect(abstention).toMatchObject({
      abstention: true,
      evidence: [],
      category: "single-session-user-abstention",
    });
  });

  it("chunks at sentence ends without losing text", () => {
    const text = "One two. Three four five! Six?";
    expect(chunkText(text, 100)).toEqual([text]);
    expect(chunkText(text, 20)).toEqual(["One two.", "Three four five!", "Six?"]);
    const chunks = chunkText(text, 12);
    expect(chunks.every((chunk) => chunk.length <= 12)).toBe(true);
    expect(chunks.join("").replace(/\s+/g, "")).toBe(text.replace(/\s+/g, ""));
  });
});

describe("synthetic set", () => {
  it("is the product's 191 entries with every labelled turn's evidence found", () => {
    const items = loadSynthetic();
    expect(items).toHaveLength(20);
    expect(items[0]!.corpus.items).toHaveLength(191);
    expect(items.every((item) => item.evidence.length > 0)).toBe(true);
    expect(buildCorpus(items[0]!.corpus).entries).toHaveLength(191);
  });
});
