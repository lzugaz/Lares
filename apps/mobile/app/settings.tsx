import { LOCAL_OWNER_EMAIL, visibleEmail } from "@lares/contracts";
import { APP_LOCALE_LABELS, accountDisplay } from "@lares/core";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { NativeSegmentedControl } from "../components/native/native-segmented-control";
import { useAccountDeletion } from "../components/settings/account-deletion";
import { AndroidNotifications } from "../components/settings/android-notifications";
import { SettingsGroup, SettingsLabel, SettingsRow } from "../components/settings/settings-group";
import { currentApiBase } from "../lib/api/api";
import { isPairedServer } from "../lib/api/server-pairing";
import { errorText } from "../lib/api/user-error";
import {
  getCachedAppearancePreference,
  mobileTokens,
  setAppearancePreference,
} from "../lib/appearance/appearance";
import { signOut } from "../lib/auth/api-auth";
import { replaceWithSignIn } from "../lib/auth/auth-routing";
import { useServerLabel } from "../lib/computer/status";
import { useUiLocale } from "../lib/i18n/i18n";
import { useSideInsets } from "../lib/layout/side-insets";
import { native, useThemedStyles } from "../lib/native/native";
import { getAppVersionInfo } from "../lib/platform/app-version";
import { openExternalUrl } from "../lib/platform/open-url";
import { accountRpcQuery } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";
import { confirmDisconnect, confirmUnsentSendLoss } from "../lib/thread/send/unsent-send-warning";

const PRIVACY_URL = "https://www.uselares.dev/privacy/";

export default function Settings() {
  const serverLabel = useServerLabel(currentApiBase());
  const sideInsets = useSideInsets();
  const router = useRouter();
  const { t } = useLingui();
  const locale = useUiLocale();
  const styles = useThemedStyles(createStyles);
  const { data: me } = useScreenQuery(accountRpcQuery("me"));
  const paired = isPairedServer(currentApiBase());
  // The computer's own owner has a placeholder address and no account to delete. On a paired
  // phone that row waits for `me`, so it never flashes up first.
  const localOwner = me ? me.email === LOCAL_OWNER_EMAIL : paired;
  const email = visibleEmail(me?.email);
  const account = accountDisplay(me ?? {}, localOwner ? t`You` : t`Your account`);
  const deletion = useAccountDeletion();
  const signingOut = useRef(false);
  const [pendingSignOut, setPendingSignOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const version = getAppVersionInfo().nativeLabel;

  async function handleSignOut() {
    if (signingOut.current) return;
    signingOut.current = true;
    if (await (paired ? confirmDisconnect() : confirmUnsentSendLoss("sign-out"))) {
      setPendingSignOut(true);
      setSignOutError(null);
      try {
        await signOut({ allAccounts: true });
        replaceWithSignIn();
        return;
      } catch (err) {
        const failed = paired ? t`Could not disconnect` : t`Could not sign out`;
        setSignOutError(errorText(err, failed));
        setPendingSignOut(false);
      }
    }
    signingOut.current = false;
  }

  return (
    <>
      <ScrollView
        style={[styles.screen, sideInsets]}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
      >
        <SettingsGroup>
          <SettingsRow
            accessible
            title={account.label}
            detail={email && account.label !== email ? email : undefined}
          />
          <SettingsRow
            disabled={pendingSignOut}
            dimmed={pendingSignOut}
            onPress={() => void handleSignOut()}
            title={paired ? t`Disconnect` : t`Sign out`}
            trailing={pendingSignOut ? <ActivityIndicator /> : undefined}
          />
        </SettingsGroup>
        {signOutError ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {signOutError}
          </Text>
        ) : null}

        <SettingsGroup>
          <SettingsRow
            accessibilityLabel={t`Computer`}
            accessibilityValue={{ text: serverLabel }}
            chevron="right"
            onPress={() => router.push("/server")}
            title={t`Computer`}
            value={serverLabel}
          />
          {Platform.OS === "ios" ? (
            <SettingsRow
              chevron="right"
              onPress={() => void Linking.openSettings()}
              title={t`Notifications`}
            />
          ) : null}
        </SettingsGroup>
        {Platform.OS === "android" ? <AndroidNotifications /> : null}

        <View style={styles.section}>
          <SettingsLabel>{t`Appearance`}</SettingsLabel>
          <NativeSegmentedControl
            accessibilityLabel={t`Appearance`}
            onChange={(value) => void setAppearancePreference(value)}
            options={[
              { value: "system", label: t`System` },
              { value: "light", label: t`Light` },
              { value: "dark", label: t`Dark` },
            ]}
            value={getCachedAppearancePreference()}
          />
        </View>

        <SettingsGroup>
          <SettingsRow
            accessibilityLabel={t`Language`}
            accessibilityValue={{ text: APP_LOCALE_LABELS[locale] }}
            chevron="right"
            onPress={() => router.push("/language")}
            title={t`Language`}
            value={APP_LOCALE_LABELS[locale]}
          />
          <SettingsRow
            chevron="right"
            onPress={() => router.push("/ai-data-sharing")}
            title={t`AI data sharing`}
          />
          <SettingsRow
            accessibilityRole="link"
            onPress={() => void openExternalUrl(PRIVACY_URL)}
            title={t`Privacy`}
          />
        </SettingsGroup>

        {localOwner ? null : (
          <>
            <SettingsGroup>
              <SettingsRow
                accessibilityRole="button"
                destructive
                dimmed={deletion.pending}
                disabled={deletion.pending}
                onPress={() => void deletion.request()}
                title={t`Delete account`}
                trailing={
                  deletion.pending ? (
                    <ActivityIndicator color={mobileTokens().destructive} />
                  ) : undefined
                }
              />
            </SettingsGroup>
            {deletion.error ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {deletion.error}
              </Text>
            ) : null}
          </>
        )}

        <Text style={styles.note}>{t`Everything else is set up in Lares on your computer.`}</Text>
        {version ? <Text style={styles.note}>{version}</Text> : null}
      </ScrollView>
      {deletion.dialog}
    </>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: { padding: 16, gap: 22, paddingBottom: 40 },
    section: { gap: 7 },
    error: { color: mobileTokens().destructive, fontSize: 15, paddingHorizontal: 16 },
    note: { color: native.secondaryLabel, fontSize: 13, textAlign: "center" },
  });
}
