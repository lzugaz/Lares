import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, TextInput } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { NativeActionButton } from "../../../components/native/native-action-button";
import { errorText } from "../../../lib/api/user-error";
import { mobileTokens } from "../../../lib/appearance/appearance";
import { useSideInsets } from "../../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../../lib/native/native";
import { useScreenHeader } from "../../../lib/navigation/screen-header";
import type { AboutYouEntry } from "../../../lib/settings/about-you";
import { useAboutYouEntrySave } from "../../../lib/settings/about-you";

/**
 * One thing the signed-in person's bots remember about them: their saved city, a shared fact or a
 * bot's private note.
 */
export default function AboutYouEntryScreen() {
  const params = useLocalSearchParams<{
    kind: AboutYouEntry["kind"];
    text: string;
    documentId?: string;
    revision?: string;
    line?: string;
  }>();
  const { kind, text, documentId } = params;
  const entry: AboutYouEntry = {
    kind,
    text,
    documentId,
    revision: params.revision === undefined ? undefined : Number(params.revision),
    line: params.line === undefined ? undefined : Number(params.line),
  };
  const router = useRouter();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const { t } = useLingui();
  const [draft, setDraft] = useState(text);
  const [closing, setClosing] = useState(false);

  const change = useAboutYouEntrySave({
    entry,
    onSaved: () => setClosing(true),
    onConflict: () =>
      Alert.alert(t`This note changed`, undefined, [
        { text: t`Close`, onPress: () => setClosing(true) },
      ]),
  });
  useEffect(() => {
    if (closing) router.back();
  }, [closing, router]);

  const trimmed = draft.trim();
  const busy = change.pending || closing;
  const canSave = !busy && trimmed.length > 0 && trimmed !== text;

  function confirmDelete() {
    Alert.alert(t`Delete`, text, [
      { text: t`Cancel`, style: "cancel" },
      { text: t`Delete`, style: "destructive", onPress: () => change.run(null) },
    ]);
  }

  useScreenHeader({
    title: kind === "location" ? t`Your city or area` : "",
    action: { label: t`Save`, disabled: !canSave, onPress: () => change.run(trimmed) },
  });

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
      >
        <TextInput
          value={draft}
          onChangeText={setDraft}
          accessibilityLabel={t`Edit`}
          editable={!busy}
          maxLength={500}
          multiline
          textAlignVertical="top"
          style={styles.editor}
        />
        {change.error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {errorText(change.error, t`Could not save`)}
          </Text>
        ) : null}
        <NativeActionButton
          disabled={busy}
          fill={false}
          label={t`Delete`}
          onPress={confirmDelete}
          prominence="destructive"
        />
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { padding: 16, gap: 14 },
    editor: {
      minHeight: 120,
      borderRadius: 12,
      backgroundColor: native.fill,
      color: native.label,
      padding: 14,
      fontSize: 15,
      lineHeight: 21,
    },
    error: { color: mobileTokens().destructive, fontSize: 13 },
  });
}
