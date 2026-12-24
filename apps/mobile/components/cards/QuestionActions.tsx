import type { MessageBlock } from "@lares/contracts";
import {
  askOptionLetter,
  askQuestions,
  askQuestionsAnswer,
  readAskQuestionsAnswer,
} from "@lares/core";
import { typeScale } from "@lares/ui-tokens";
import { useLingui } from "@lingui/react/macro";
import type { ComponentProps } from "react";
import { useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { errorText } from "../../lib/api/user-error";
import { mobileTokens } from "../../lib/appearance/appearance";
import { askOptions } from "../../lib/messages/message-presentation";
import { native } from "../../lib/native/native";
import { NativeActionButton } from "../native/native-action-button";
import { AskActions } from "./AskActions";

type Props = Omit<ComponentProps<typeof AskActions>, "actions" | "approval" | "selectedAnswer"> & {
  block: Extract<MessageBlock, { kind: "ask" }>;
};

/** The answers of a question card: one tap for a single question, or several sent together. */
export function QuestionActions({ block, ...props }: Props) {
  const selectedAnswer = props.disabled ? block.answer : undefined;
  if (askQuestions(block).length)
    return <SeveralQuestions block={block} {...props} selectedAnswer={selectedAnswer} />;
  return (
    <AskActions
      {...props}
      actions={askOptions(block)}
      approval={false}
      selectedAnswer={selectedAnswer}
    />
  );
}

/** The card's title is the first question. One left alone is left to the bot. */
function SeveralQuestions({
  block,
  disabled,
  selectedAnswer,
  answerIsSeparate,
  onAnswer,
  accessibilityActions,
  onAccessibilityAction,
}: Props & { selectedAnswer?: string }) {
  const { t } = useLingui();
  const tokens = mobileTokens();
  const [picked, setPicked] = useState<Record<number, string | undefined>>({});
  const [typed, setTyped] = useState<Record<number, string | undefined>>({});
  const [submitting, setSubmitting] = useState(false);
  const questions = askQuestions(block);
  const answers = answerIsSeparate ? undefined : readAskQuestionsAnswer(questions, selectedAnswer);
  const answer = askQuestionsAnswer(
    questions,
    questions.map((_, index) => typed[index]?.trim() || picked[index]),
  );
  const inactive = disabled || submitting;

  async function submit() {
    setSubmitting(true);
    try {
      await onAnswer(answer);
    } catch (error) {
      Alert.alert(t`Could not submit answer`, errorText(error, t`Please try again.`));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <View style={{ gap: 16, marginTop: 12 }}>
      {questions.map((question, index) => {
        const chosen = answers ? answers[index] : picked[index];
        const own = answers && chosen && !question.options.includes(chosen) ? [chosen] : [];
        return (
          <View key={question.text} style={{ gap: 8 }}>
            {index > 0 ? (
              <Text
                style={{
                  ...typeScale.body,
                  color: disabled ? tokens.mutedForeground : tokens.foreground,
                }}
              >
                {question.text}
              </Text>
            ) : null}
            {[...question.options, ...own].map((option, place) => {
              const selected = option === chosen;
              // An answered question keeps only its answer.
              if (answers && chosen && !selected) return null;
              return (
                <Pressable
                  key={option}
                  accessibilityRole="button"
                  accessibilityLabel={option}
                  accessibilityState={{ disabled: inactive, selected }}
                  accessibilityActions={accessibilityActions}
                  onAccessibilityAction={onAccessibilityAction}
                  disabled={inactive}
                  onPress={() => {
                    setPicked({ ...picked, [index]: selected ? undefined : option });
                    setTyped({ ...typed, [index]: undefined });
                  }}
                  style={({ pressed }) => [
                    styles.option,
                    {
                      backgroundColor: pressed ? native.fillPressed : native.page,
                      opacity: inactive && !selected ? 0.6 : 1,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.letter,
                      selected
                        ? { backgroundColor: tokens.foreground }
                        : { borderWidth: 1, borderColor: tokens.border },
                    ]}
                  >
                    <Text
                      style={[
                        styles.letterText,
                        { color: selected ? tokens.background : tokens.mutedForeground },
                      ]}
                    >
                      {askOptionLetter(place)}
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.label,
                      { color: disabled && !selected ? tokens.mutedForeground : tokens.foreground },
                    ]}
                  >
                    {option}
                  </Text>
                </Pressable>
              );
            })}
            {disabled ? null : (
              <TextInput
                accessibilityLabel={t`Something else`}
                placeholder={t`Something else`}
                placeholderTextColor={tokens.mutedForeground}
                value={typed[index] ?? ""}
                editable={!submitting}
                onChangeText={(text) => {
                  setTyped({ ...typed, [index]: text });
                  setPicked({ ...picked, [index]: undefined });
                }}
                style={[
                  styles.option,
                  styles.label,
                  { backgroundColor: native.page, color: tokens.foreground },
                ]}
              />
            )}
          </View>
        );
      })}
      {disabled ? null : (
        <NativeActionButton
          label={t`Send`}
          prominence="primary"
          disabled={!answer || submitting}
          busy={submitting}
          onPress={() => void submit()}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  option: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  label: { ...typeScale.body, flex: 1 },
  letter: {
    alignItems: "center",
    borderRadius: 7,
    height: 24,
    justifyContent: "center",
    width: 24,
  },
  letterText: { fontSize: 13, fontWeight: "500" },
});
