import { readFileSync } from "node:fs";
import type { Corpus, EvalItem, MemoryItem } from "./types.js";
import { memoryLine } from "./types.js";

type Turn = { speaker: string; dia_id: string; text: string; blip_caption?: string };
type Sample = {
  sample_id: string;
  conversation: Record<string, unknown>;
  observation?: Record<string, Record<string, Array<[string, string | string[]]>>>;
  qa: Array<{
    question: string;
    answer?: string | number;
    adversarial_answer?: string;
    evidence?: string[];
    category: number;
  }>;
};

/** Category numbers as the LoCoMo release uses them (Maharana et al., 2024). */
const CATEGORIES: Record<number, string> = {
  1: "multi-hop",
  2: "temporal",
  3: "open-domain",
  4: "single-hop",
  5: "adversarial",
};

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/** "1:56 pm on 8 May, 2023" -> "2023-05-08". */
export function locomoDate(text: string): string | undefined {
  const match = /(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})/.exec(text);
  const month = match ? MONTHS.indexOf(match[2]!.toLowerCase()) : -1;
  if (!match || month < 0) return undefined;
  return `${match[3]}-${String(month + 1).padStart(2, "0")}-${match[1]!.padStart(2, "0")}`;
}

/** Evidence ids in a LoCoMo reference: "D1:3", "D1:3; D2:5", or a list of them. */
function diaIds(value: string | string[]): string[] {
  return (Array.isArray(value) ? value : [value])
    .flatMap((part) => part.split(/[\s,;]+/))
    .map((part) => part.trim())
    .filter((part) => /^D\d+:\d+$/.test(part));
}

function sessions(sample: Sample) {
  return Object.keys(sample.conversation)
    .map((key) => /^session_(\d+)$/.exec(key))
    .filter((match): match is RegExpExecArray => Boolean(match))
    .map((match) => Number(match[1]))
    .sort((a, b) => a - b)
    .map((n) => ({
      n,
      date: String(sample.conversation[`session_${n}_date_time`] ?? ""),
      turns: (sample.conversation[`session_${n}`] as Turn[]) ?? [],
    }));
}

const stamp = (date: string | undefined) => (date ? ` (saved ${date})` : "");

/**
 * `observations`: the release's per-session facts (`observation`), each tied to the turn it came
 * from; the closest public analogue of the short notes Lares memory keeps. `turns`: every
 * dialogue turn as one entry, a raw transcript memory.
 */
export function locomoCorpus(sample: Sample, mode: "observations" | "turns"): Corpus {
  const items: MemoryItem[] = [];
  for (const session of sessions(sample)) {
    const date = locomoDate(session.date);
    const heading = `## Session ${session.n} (${session.date})`;
    if (mode === "turns") {
      for (const turn of session.turns) {
        const photo = turn.blip_caption ? ` [shares a photo: ${turn.blip_caption}]` : "";
        items.push({
          id: `${sample.sample_id}:${turn.dia_id}`,
          line: memoryLine(`${turn.speaker}: ${turn.text}${photo}`) + stamp(date),
          heading,
          sources: [turn.dia_id],
        });
      }
      continue;
    }
    const facts = sample.observation?.[`session_${session.n}_observation`] ?? {};
    for (const [speaker, list] of Object.entries(facts))
      list.forEach(([fact, reference], index) => {
        items.push({
          id: `${sample.sample_id}:S${session.n}:${speaker}:${index}`,
          line: memoryLine(fact) + stamp(date),
          heading,
          sources: diaIds(reference),
        });
      });
  }
  return { id: `${sample.sample_id}:${mode}`, items };
}

export function loadLocomo(
  file: string,
  mode: "observations" | "turns",
  options: { includeAdversarial: boolean },
): EvalItem[] {
  const samples = JSON.parse(readFileSync(file, "utf8")) as Sample[];
  return samples.flatMap((sample) => {
    const corpus = locomoCorpus(sample, mode);
    const lastDate = sessions(sample).at(-1)?.date;
    return sample.qa
      .map((qa, index) => ({ qa, index }))
      .filter(({ qa }) => options.includeAdversarial || qa.category !== 5)
      .map(({ qa, index }) => ({
        id: `${sample.sample_id}:q${index}`,
        dataset: mode === "turns" ? "locomo-turns" : "locomo",
        group: sample.sample_id,
        category: CATEGORIES[qa.category] ?? String(qa.category),
        question: qa.question,
        ...(lastDate ? { questionDate: locomoDate(lastDate) ?? lastDate } : {}),
        // Adversarial questions ask about something never said: the right answer is that.
        answer: qa.category === 5 ? "Not mentioned in the conversation." : String(qa.answer ?? ""),
        abstention: qa.category === 5,
        corpus,
        evidence: diaIds(qa.evidence ?? []),
      }));
  });
}
