/** Bump when the wording changes: answers are only comparable within a version. */
export const ANSWER_PROMPT_VERSION = "answer-v2";

/**
 * The memory block is the product's own rendering (`buildAgentMemoryPrompt`). The eval has no
 * tools, so the model is told to answer from what it is shown. `tag` is unique per request so
 * the runtime never reuses a cached prefix from another condition.
 */
export function answerSystemPrompt(memoryBlock: string | undefined, tag: string): string {
  return [
    `Conversation ${tag}.`,
    "You are a helpful assistant with long-term memory of earlier conversations with the user.",
    memoryBlock ?? "You have no memory entries for this conversation.",
    "Answer the user's question from your memory in one or two short sentences. You cannot search for more. If your memory does not contain the answer, say you don't know.",
  ].join("\n\n");
}

export function answerUserPrompt(question: string, date?: string): string {
  return date ? `(Today is ${date}.) ${question}` : question;
}
