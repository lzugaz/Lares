import { ChatMarkdown } from "@lares/chat-ui/web";
import type { AskQuestion } from "@lares/contracts";
import { askOptionLetter, askQuestionsAnswer } from "@lares/core";
import { Button, Input } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { OptionRow } from "./OptionRow";

/**
 * The options of a card with several questions, sent together. The card's title is the first
 * question. A question may be left alone, which leaves it to the bot.
 */
export function AskQuestions({
  questions,
  answers,
  closed,
  submitting,
  onSubmit,
}: {
  questions: readonly AskQuestion[];
  /** What each question was answered with, once the card is answered. */
  answers?: readonly (string | undefined)[];
  closed: boolean;
  submitting: boolean;
  onSubmit: (answer: string) => void;
}) {
  const { t } = useLingui();
  const [picked, setPicked] = useState<Record<number, string | undefined>>({});
  const [typed, setTyped] = useState<Record<number, string | undefined>>({});
  const answer = askQuestionsAnswer(
    questions,
    questions.map((_, index) => typed[index]?.trim() || picked[index]),
  );
  return (
    <form
      className="mt-2.5 space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (answer && !submitting) onSubmit(answer);
      }}
    >
      {questions.map((question, index) => {
        const chosen = answers ? answers[index] : picked[index];
        const own = answers && chosen && !question.options.includes(chosen) ? chosen : undefined;
        return (
          <fieldset key={question.text} aria-label={question.text} className="min-w-0">
            {index > 0 ? (
              <div
                className={
                  closed
                    ? "mb-1.5 text-body-lg leading-[1.5] text-foreground/55"
                    : "mb-1.5 text-body-lg leading-[1.5] text-foreground"
                }
              >
                <ChatMarkdown>{question.text}</ChatMarkdown>
              </div>
            ) : null}
            <div className="space-y-0.5">
              {question.options.map((option, place) =>
                answers && chosen && option !== chosen ? null : (
                  <OptionRow
                    key={option}
                    letter={askOptionLetter(place)}
                    selected={answers || !closed ? option === chosen : undefined}
                    dimmed={closed && option !== chosen}
                    disabled={closed || submitting}
                    onClick={() => {
                      setPicked({ ...picked, [index]: option === chosen ? undefined : option });
                      setTyped({ ...typed, [index]: undefined });
                    }}
                  >
                    {option}
                  </OptionRow>
                ),
              )}
              {own ? (
                <OptionRow
                  letter={askOptionLetter(question.options.length)}
                  selected
                  disabled
                  onClick={() => undefined}
                >
                  {own}
                </OptionRow>
              ) : null}
              {closed ? null : (
                <Input
                  size="sm"
                  aria-label={t`Something else`}
                  placeholder={t`Something else`}
                  value={typed[index] ?? ""}
                  disabled={submitting}
                  onChange={(event) => {
                    setTyped({ ...typed, [index]: event.target.value });
                    setPicked({ ...picked, [index]: undefined });
                  }}
                  className="border-transparent bg-transparent ps-10 text-body-lg shadow-none dark:bg-transparent md:text-body-lg"
                />
              )}
            </div>
          </fieldset>
        );
      })}
      {closed ? null : (
        <Button type="submit" disabled={!answer || submitting}>
          {submitting ? <Trans>Sending…</Trans> : <Trans>Send</Trans>}
        </Button>
      )}
    </form>
  );
}
