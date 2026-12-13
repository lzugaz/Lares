import type { DecisionQuestion } from "@lares/adapter-kit";

/** Bump when the question or its options change: answers are only comparable within a version. */
export const MEMORY_RELEVANCE_VERSION = "memory-relevance-v1";

/** Asked once per candidate entry; the state carries the message being answered. */
export function memoryRelevanceQuestion(entry: string): DecisionQuestion {
  return {
    type: "choice",
    instructions: `A bot is about to answer this message. Does it need this note from its memory to answer well?\nNote: ${entry}`,
    criteria: {
      needed: "the note is about what the message asks or changes how to answer it",
      not_needed: "the note is about something else",
    },
  };
}
