import type { AskQuestion } from "@lares/contracts";
import { MAX_MORE_ASK_QUESTIONS } from "@lares/contracts";

/** The choices of one ask_user question, or the error the model can correct. */
export function askUserOptions(value: unknown): string[] {
  const options = Array.isArray(value) ? value.map((option) => String(option).trim()) : [];
  if (
    options.length < 2 ||
    options.length > 4 ||
    options.some((option) => option.length === 0 || option.length > 80) ||
    new Set(options).size !== options.length
  ) {
    throw new Error("ask_user requires two to four unique, non-empty options");
  }
  return options;
}

/** The other questions on the card, each held to the same rules as the first. */
export function askUserMoreQuestions(value: unknown): AskQuestion[] {
  const more = Array.isArray(value) ? value : [];
  if (more.length > MAX_MORE_ASK_QUESTIONS)
    throw new Error(`ask_user takes at most ${MAX_MORE_ASK_QUESTIONS} questions in more`);
  return more.map((item: { question?: unknown; options?: unknown } | null) => {
    const text = typeof item?.question === "string" ? item.question.trim() : "";
    if (!text || text.length > 240)
      throw new Error(
        "ask_user requires a question of up to 240 characters for each entry in more",
      );
    return { text, options: askUserOptions(item?.options) };
  });
}
