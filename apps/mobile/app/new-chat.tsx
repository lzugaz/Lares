import { defaultGroupName, GROUP_MEMBER_MAX, GROUP_NAME_MAX_LENGTH } from "@lares/contracts";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { BotAvatar } from "../components/bots/bot-avatar";
import { NativeActionButton } from "../components/native/native-action-button";
import { NativeSymbol } from "../components/native/native-symbol";
import { SettingsGroup, SettingsRow } from "../components/settings/settings-group";
import { errorText } from "../lib/api/user-error";
import { mobileTokens } from "../lib/appearance/appearance";
import { notifyInboxChanged } from "../lib/inbox/inbox-changes";
import { useSideInsets } from "../lib/layout/side-insets";
import { announceToScreenReader } from "../lib/native/announce";
import { native, useThemedStyles } from "../lib/native/native";
import { formRead, queryClient, rpcQuery, useSave } from "../lib/query/query";
import { addToSearchInbox, searchInboxSession } from "../lib/search/search-inbox";

/** Pick one bot to chat with, several for a group, or make a new bot. */
export default function NewChat() {
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const { t } = useLingui();
  const router = useRouter();
  const botsRead = useQuery(formRead(rpcQuery("bots/list")), queryClient);
  const bots = (botsRead.data ?? []).filter((bot) => !bot.archivedAt);
  const [selected, setSelected] = useState<string[]>([]);
  const [name, setName] = useState("");
  const picked = selected.flatMap((id) => bots.find((bot) => bot.id === id) ?? []);
  const isGroup = picked.length > 1;

  const failureText = (failure: Error) => errorText(failure, t`Could not create group`);
  const creation = useSave({
    save: async (ask: { name: string; botIds: string[] }, send) => {
      const askedIn = searchInboxSession();
      const group = await send("groups/create", ask);
      // The group exists by now, so it is opened even when this sheet has been closed meanwhile.
      addToSearchInbox({ kind: "group", group }, askedIn);
      notifyInboxChanged();
      router.dismissTo("/");
      router.push({ pathname: "/group-thread", params: { groupId: group.id, name: group.name } });
    },
    onFailed: (failure) => announceToScreenReader(failureText(failure)),
    closesScreen: true,
  });

  function toggle(id: string) {
    setSelected((current) =>
      current.includes(id)
        ? current.filter((value) => value !== id)
        : current.length < GROUP_MEMBER_MAX
          ? [...current, id]
          : current,
    );
  }

  function start() {
    const [first] = picked;
    if (!first) return;
    if (!isGroup) {
      router.dismissTo("/");
      router.push({ pathname: "/thread", params: { botId: first.id, name: first.name } });
      return;
    }
    creation.run({
      name: name.trim() || defaultGroupName(picked.map((bot) => bot.name)),
      botIds: picked.map((bot) => bot.id),
    });
  }

  const error = creation.error
    ? failureText(creation.error)
    : botsRead.error
      ? errorText(botsRead.error, t`Could not load bots`)
      : null;

  return (
    <View style={styles.screen}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={sideInsets}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <SettingsGroup>
          <SettingsRow
            testID="new-bot"
            title={t`New bot`}
            chevron="right"
            onPress={() => router.push("/new-bot")}
          />
        </SettingsGroup>
        <SettingsGroup label={t`Bots`}>
          {bots.map((bot) => {
            const checked = selected.includes(bot.id);
            return (
              <SettingsRow
                key={bot.id}
                testID={`pick-${bot.name}`}
                title={bot.name}
                accessibilityRole="checkbox"
                accessibilityState={{ checked }}
                leading={
                  <BotAvatar
                    color={bot.color}
                    avatarSet={bot.avatarSet}
                    identity={bot.id}
                    size={36}
                  />
                }
                trailing={
                  <NativeSymbol
                    ios={checked ? "checkmark.circle.fill" : "circle"}
                    android={checked ? "checkmark-circle" : "ellipse-outline"}
                    size={24}
                    color={checked ? mobileTokens().link : native.tertiaryLabel}
                  />
                }
                onPress={() => toggle(bot.id)}
              />
            );
          })}
        </SettingsGroup>
        {isGroup ? (
          <TextInput
            accessibilityLabel={t`Group name`}
            placeholder={defaultGroupName(picked.map((bot) => bot.name))}
            placeholderTextColor={native.tertiaryLabel}
            value={name}
            onChangeText={setName}
            maxLength={GROUP_NAME_MAX_LENGTH}
            style={styles.field}
          />
        ) : null}
        {error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
      </ScrollView>
      {picked.length > 0 ? (
        <View style={styles.footer}>
          <NativeActionButton
            fill
            label={isGroup ? t`Create group` : t`Open chat`}
            disabled={creation.pending}
            onPress={start}
            style={styles.button}
          />
        </View>
      ) : null}
    </View>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: { padding: 16, gap: 20 },
    field: {
      minHeight: 52,
      borderRadius: 16,
      paddingHorizontal: 16,
      backgroundColor: native.groupedCell,
      color: native.label,
      fontSize: 17,
    },
    error: { color: tokens.destructive, fontSize: 15, paddingHorizontal: 16 },
    footer: { padding: 16, paddingBottom: 32 },
    button: { borderRadius: 28 },
  });
}
