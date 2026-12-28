import { BOT_DESCRIPTION_MAX_LENGTH, BOT_NAME_MAX_LENGTH } from "@lares/contracts";
import { newBotLook, newBotLookInput } from "@lares/core";
import { useLingui } from "@lingui/react/macro";
import { Stack, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { BotAvatar } from "../components/bots/bot-avatar";
import { NativeActionButton } from "../components/native/native-action-button";
import { errorText } from "../lib/api/user-error";
import { mobileTokens } from "../lib/appearance/appearance";
import type { InboxBotOutcome } from "../lib/inbox/create-inbox-bot";
import { createInboxBot } from "../lib/inbox/create-inbox-bot";
import { useSideInsets } from "../lib/layout/side-insets";
import { native, useThemedStyles } from "../lib/native/native";
import { useSave } from "../lib/query/query";

type NewBotInput = Parameters<typeof createInboxBot>[0]["input"];

/** A new bot: its name and one line about its job. Creating it opens its chat. */
export default function NewBot() {
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const { t } = useLingui();
  const router = useRouter();
  const [name, setName] = useState("");
  const [job, setJob] = useState("");
  const [look] = useState(newBotLook);
  // Once the screen is gone, a creation still in flight must not open the chat.
  const gone = useRef(false);
  useEffect(
    () => () => {
      gone.current = true;
    },
    [],
  );
  const [needsModel, setNeedsModel] = useState(false);
  const creation = useSave({
    save: (input: NewBotInput, send): Promise<InboxBotOutcome> =>
      createInboxBot({
        input,
        send,
        openChat: (href) => {
          if (gone.current) return;
          router.dismissTo("/");
          router.push(href);
        },
      }),
    // A first bot with no model yet stays on this screen, which says where to set one up.
    onSaved: (outcome) => {
      if (outcome === "stale") router.back();
      else setNeedsModel(outcome === "needsModel");
    },
  });
  const trimmed = name.trim();
  const error = needsModel
    ? t`Add a model in Lares on your computer first.`
    : creation.error
      ? errorText(creation.error, t`Could not create bot`)
      : null;
  // Create keeps focus after a failure, so speak it.
  useEffect(() => {
    if (error) AccessibilityInfo.announceForAccessibility(error);
  }, [error]);

  function create() {
    if (!trimmed || creation.pending) return;
    creation.run({ name: trimmed, description: job.trim(), ...newBotLookInput(look) });
  }

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={[styles.screen, sideInsets]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <Stack.Screen options={{ title: t`New bot` }} />
      <View style={styles.avatar}>
        <BotAvatar color={look.color} identity={look.id} size={88} />
      </View>
      <TextInput
        testID="bot-name"
        autoFocus
        accessibilityLabel={t`Name`}
        placeholder={t`Name`}
        placeholderTextColor={native.tertiaryLabel}
        value={name}
        onChangeText={setName}
        maxLength={BOT_NAME_MAX_LENGTH}
        autoCapitalize="words"
        autoCorrect={false}
        editable={!creation.pending}
        returnKeyType="next"
        style={styles.field}
      />
      <TextInput
        testID="bot-job"
        accessibilityLabel={t`What is its job?`}
        placeholder={t`What is its job?`}
        placeholderTextColor={native.tertiaryLabel}
        value={job}
        onChangeText={setJob}
        maxLength={BOT_DESCRIPTION_MAX_LENGTH}
        editable={!creation.pending}
        returnKeyType="done"
        onSubmitEditing={create}
        style={styles.field}
      />
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <NativeActionButton
        fill
        label={creation.pending ? t`Creating…` : t`Create`}
        disabled={!trimmed || creation.pending}
        onPress={create}
        style={styles.button}
      />
    </ScrollView>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: tokens.background },
    content: { padding: 20, gap: 12 },
    avatar: { alignItems: "center", paddingVertical: 8 },
    field: {
      minHeight: 52,
      borderRadius: 12,
      paddingHorizontal: 16,
      paddingVertical: 14,
      backgroundColor: native.fill,
      color: native.label,
      fontSize: 17,
    },
    error: { color: tokens.destructive, fontSize: 15 },
    button: { marginTop: 8, borderRadius: 28 },
  });
}
