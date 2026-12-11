import type { DecisionQuestion } from "@rakazo/adapter-kit";

/** Bump when the question or its options change: answers are only comparable within a version. */
export const OWNER_ATTENTION_VERSION = "owner-attention-v1";

export const OWNER_ATTENTION_QUESTION: DecisionQuestion = {
  type: "choice",
  instructions:
    "A bot working for its owner just reached this moment. How should the owner be told, if at all?",
  criteria: {
    none: "routine work that went fine and needs nothing from the owner",
    "in-app": "worth seeing when the owner next opens the app, but not time-sensitive",
    text: "the owner should know soon: a decision is waiting on them or something went wrong",
    call: "urgent: money, safety, or a deadline will be missed unless the owner acts right now",
  },
};
