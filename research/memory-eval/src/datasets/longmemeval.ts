import { readFileSync } from "node:fs";
import type { EvalItem, MemoryItem } from "./types.js";
import { memoryLine } from "./types.js";

type Turn = { role: "user" | "assistant"; content: string; has_answer?: boolean };
type Question = {
  question_id: string;
  question_type: string;
  question: string;
  answer: string | number;
  question_date: string;
  haystack_session_ids: string[];
  haystack_dates: string[];
  haystack_sessions: Turn[][];
  answer_session_ids: string[];
};

/** Longest entry; a longer turn is split at sentence ends so every entry stays a short line. */
export const LONGMEMEVAL_ENTRY_CHARS = 600;

/** "2023/05/20 (Sat) 02:21" -> "2023-05-20". */
export function longMemEvalDate(text: string): string | undefined {
  const match = /(\d{4})\/(\d{2})\/(\d{2})/.exec(text);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : undefined;
}

/** Splits text into pieces of at most `max` characters, preferring sentence boundaries. */
export function chunkText(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const sentences = text.match(/[^.!?]+(?:[.!?]+|$)\s*/g) ?? [text];
  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    for (let start = 0; start < sentence.length; start += max) {
      const piece = sentence.slice(start, start + max);
      if (current && current.length + piece.length > max) {
        chunks.push(current.trim());
        current = "";
      }
      current += piece;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

/**
 * Each question brings its own haystack of chat sessions. Every turn becomes one or more entries
 * carrying the turn id and session id as evidence. Gold evidence is the turns the release marks
 * `has_answer`, or the answer sessions when no turn is marked.
 */
export function loadLongMemEval(file: string, dataset = "longmemeval-s"): EvalItem[] {
  const questions = JSON.parse(readFileSync(file, "utf8")) as Question[];
  return questions.map((question) => {
    const items: MemoryItem[] = [];
    const evidenceTurns: string[] = [];
    question.haystack_sessions.forEach((session, s) => {
      const sessionId = question.haystack_session_ids[s] ?? `s${s}`;
      const dateText = question.haystack_dates[s] ?? "";
      const date = longMemEvalDate(dateText);
      session.forEach((turn, t) => {
        const turnId = `${sessionId}:${t}`;
        if (turn.has_answer) evidenceTurns.push(turnId);
        const speaker = turn.role === "user" ? "User" : "Assistant";
        chunkText(memoryLine(turn.content), LONGMEMEVAL_ENTRY_CHARS).forEach((chunk, c) => {
          items.push({
            id: `${turnId}:${c}`,
            line: `${speaker}: ${chunk}${date ? ` (saved ${date})` : ""}`,
            heading: `## Chat ${s + 1} (${dateText})`,
            sources: [turnId, sessionId],
          });
        });
      });
    });
    const abstention = question.question_id.endsWith("_abs");
    return {
      id: question.question_id,
      dataset,
      group: question.question_id,
      category: abstention ? `${question.question_type}-abstention` : question.question_type,
      question: question.question,
      questionDate: longMemEvalDate(question.question_date) ?? question.question_date,
      answer: String(question.answer),
      abstention,
      corpus: { id: question.question_id, items },
      evidence: abstention
        ? []
        : evidenceTurns.length
          ? evidenceTurns
          : question.answer_session_ids,
    };
  });
}
