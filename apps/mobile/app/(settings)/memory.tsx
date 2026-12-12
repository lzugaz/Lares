import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { NativeActionButton } from "../../components/native/native-action-button";
import { SettingsGroup, SettingsRow } from "../../components/settings/settings-group";
import { errorText } from "../../lib/api/user-error";
import { mobileTokens } from "../../lib/appearance/appearance";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../lib/native/native";
import { queryClient, rpcQuery } from "../../lib/query/query";
import { aboutYouSections, useAboutYou } from "../../lib/settings/about-you";

/**
 * What the signed-in person's bots remember about them, then the notes every bot in this space
 * shares. A bot's own notes live in its chat settings.
 */
export default function MemoryScreen() {
  const router = useRouter();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const { t } = useLingui();
  const read = rpcQuery("memory/list", { scope: "user" });
  // A refetch replaces one still running, so a slow earlier read cannot bring back a deleted note.
  const { data: notes, error: failure, refetch } = useQuery(read, queryClient);
  const error = failure ? errorText(failure, t`Could not load memory`) : null;
  const { about, error: aboutFailure, refetch: refetchAbout, forget } = useAboutYou();
  const sections = about ? aboutYouSections(about) : [];
  const [refreshing, setRefreshing] = useState(false);

  // Bots write memory as they run, and a note may have changed in its editor.
  useFocusEffect(
    useCallback(() => {
      void refetch();
      void refetchAbout();
    }, [refetch, refetchAbout]),
  );

  async function refresh() {
    setRefreshing(true);
    await Promise.all([refetch(), refetchAbout()]);
    setRefreshing(false);
  }

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        <Text accessibilityRole="header" style={styles.heading}>
          {t`What your bots know about you`}
        </Text>
        {about ? (
          <>
            {sections.length === 0 ? (
              <Text style={styles.secondary}>
                {t`Nothing yet. Bots save lasting facts about you as you chat.`}
              </Text>
            ) : null}
            {sections.map((section) => (
              <SettingsGroup
                key={section.key}
                label={section.bot?.name ?? t`Shared by all your bots`}
                footer={section.bot?.space ?? undefined}
              >
                {section.rows.map(({ key, entry, archived }) => (
                  <SettingsRow
                    key={key}
                    accessibilityRole="button"
                    chevron="right"
                    dimmed={archived}
                    detail={entry.kind === "location" ? t`Your city or area` : undefined}
                    onPress={() =>
                      router.push({ pathname: "/about-you/entry", params: { ...entry } })
                    }
                    title={entry.text}
                  />
                ))}
              </SettingsGroup>
            ))}
            {sections.length === 0 ? null : (
              <NativeActionButton
                disabled={forget.pending}
                fill={false}
                label={t`Forget everything about me`}
                onPress={() =>
                  Alert.alert(
                    t`Forget everything about you?`,
                    t`Your bots lose your shared profile, your saved city and their private memory of you. Memory shared by a whole space stays.`,
                    [
                      { text: t`Cancel`, style: "cancel" },
                      {
                        text: t`Forget everything`,
                        style: "destructive",
                        onPress: () => forget.run(undefined),
                      },
                    ],
                  )
                }
                prominence="destructive"
              />
            )}
          </>
        ) : null}
        {aboutFailure && !about ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {errorText(aboutFailure, t`Could not load`)}
          </Text>
        ) : null}
        {forget.error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {errorText(forget.error, t`Could not save`)}
          </Text>
        ) : null}
        {!notes && !error ? (
          <ActivityIndicator color={native.secondaryLabel} accessibilityLabel={t`Loading…`} />
        ) : null}
        {notes?.length === 0 ? (
          <Text style={styles.secondary}>{t`Nothing remembered yet`}</Text>
        ) : null}
        {notes?.length ? (
          <SettingsGroup>
            {notes.map((note) => (
              <SettingsRow
                key={note.id}
                accessibilityRole="button"
                chevron="right"
                onPress={() => router.push({ pathname: "/memory-note", params: { id: note.id } })}
                title={note.path}
              />
            ))}
          </SettingsGroup>
        ) : null}
        {error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
        {error && !notes ? (
          <NativeActionButton
            fill={false}
            label={t`Retry`}
            // Back to the spinner while it reads again.
            onPress={() => void queryClient.resetQueries({ queryKey: read.queryKey })}
            prominence="secondary"
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: { padding: 20, gap: 16 },
    heading: { color: native.label, fontSize: 20, fontWeight: "600" },
    secondary: { color: native.secondaryLabel, fontSize: 15 },
    error: { color: mobileTokens().destructive, fontSize: 13 },
  });
}
