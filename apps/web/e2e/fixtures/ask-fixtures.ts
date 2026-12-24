import type { MessageBlock } from "@lares/contracts";

/** One card with several questions, waiting for its answer. */
export const severalQuestionsAsk = {
  kind: "ask",
  text: "Who is the gift for?",
  status: "pending",
  actions: [
    { id: "choice-1", label: "My partner" },
    { id: "choice-2", label: "A friend" },
    { id: "choice-3", label: "A colleague" },
  ],
  moreQuestions: [
    { text: "How much do you want to spend?", options: ["Under $50", "$50 to $100", "Over $100"] },
    { text: "When do you need it?", options: ["This week", "No rush"] },
  ],
} satisfies MessageBlock;

/** The same card answered with a choice, typed words and one question left to the bot. */
export const answeredSeveralQuestionsAsk = {
  ...severalQuestionsAsk,
  status: "answered",
  answer: "Who is the gift for? A friend\nHow much do you want to spend? About $70",
} satisfies MessageBlock;
