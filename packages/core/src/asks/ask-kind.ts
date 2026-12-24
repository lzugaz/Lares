import type { AskQuestion, MessageBlock } from "@lares/contracts";
import { AGENT_IMPORT_ASK_ACTION_ID } from "@lares/contracts";

type AskBlock = Extract<MessageBlock, { kind: "ask" }>;

export function isSecretAskBlock(block: {
  kind: string;
  input?: string;
  approvalEffectId?: string;
}): boolean {
  return block.kind === "ask" && block.input === "secret" && !block.approvalEffectId;
}

/** A conversational question, separate from permission and protected-input requests. */
export function isQuestionAskBlock(block: MessageBlock): boolean {
  return (
    block.kind === "ask" &&
    !isSecretAskBlock(block) &&
    !block.approvalEffectId &&
    !block.instructionUpdate
  );
}

/** The letter a question card shows beside its option at `index`, so a typed "B" means that option. */
export function askOptionLetter(index: number): string {
  return String.fromCharCode(65 + index);
}

/** Everything a card asks, for readers that show no options. */
export function askText(block: { text: string; moreQuestions?: readonly AskQuestion[] }): string {
  return [block.text, ...(block.moreQuestions ?? []).map(({ text }) => text)].join(" ");
}

/** The questions of a card that asks several, first one included; empty for any other card. */
export function askQuestions(block: AskBlock): AskQuestion[] {
  if (!block.moreQuestions?.length || !isQuestionAskBlock(block)) return [];
  const options = (block.actions ?? [])
    .filter((action) => action.id !== AGENT_IMPORT_ASK_ACTION_ID)
    .map((action) => action.label);
  return [{ text: block.text, options }, ...block.moreQuestions];
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * One answer to a card with several questions: a line for each answered question, with what was
 * picked or typed for it. A question left alone is left out, which leaves it to the bot.
 */
export function askQuestionsAnswer(
  questions: readonly AskQuestion[],
  answers: readonly (string | undefined)[],
): string {
  return questions
    .flatMap(({ text }, index) => {
      const answer = oneLine(answers[index] ?? "");
      return answer ? [`${oneLine(text)} ${answer}`] : [];
    })
    .join("\n");
}

/** What each question was answered with, for a card to show; undefined for any other reply. */
export function readAskQuestionsAnswer(
  questions: readonly AskQuestion[],
  answer: string | undefined,
): (string | undefined)[] | undefined {
  const lines = answer?.split("\n") ?? [];
  const answers = questions.map(({ text }) => {
    const start = `${oneLine(text)} `;
    return lines.find((line) => line.startsWith(start))?.slice(start.length);
  });
  return answers.some(Boolean) ? answers : undefined;
}
