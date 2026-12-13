/**
 * Bump on any change to the rubric or its wording: verdicts are only comparable within a version,
 * and the judge-agreement check must be redone for a new one.
 */
export const JUDGE_RUBRIC_VERSION = "memory-answer-judge-v1";

export const JUDGE_SYSTEM_PROMPT = `You grade answers from an assistant that answers questions about earlier conversations from its memory. You compare the response with a gold answer.

Rubric:
- CORRECT when the response states the information in the gold answer. Wording, extra detail and longer phrasing are fine as long as they do not contradict the gold answer. Dates and times may be written differently or relative to the question date if they name the same time. For a list, the response must give the gold items; it may add context but not wrong items presented as the answer.
- CORRECT when the gold answer says the information is not available or was never mentioned, and the response says it does not know, cannot find it, or that it was not mentioned.
- WRONG when the response gives different information, misses the key fact, hedges between several answers, or says it does not know while the gold answer has the information.
- Judge only the content, never style or length.

Reply with JSON only: {"reason": "<one short sentence>", "verdict": "CORRECT" | "WRONG"}`;

export function judgeUserPrompt(input: {
  question: string;
  gold: string;
  response: string;
  questionDate?: string;
}): string {
  return [
    input.questionDate ? `Question date: ${input.questionDate}` : "",
    `Question: ${input.question}`,
    `Gold answer: ${input.gold}`,
    `Response: ${input.response}`,
  ]
    .filter(Boolean)
    .join("\n");
}
