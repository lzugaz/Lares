import type { LinkFavicons } from "@lares/chat-ui/native";
import {
  CodeCopyButtonContext,
  LinkFaviconsContext,
  MarkdownLinkPromptProvider,
  MermaidDiagramContext,
  RemoteImagesContext,
} from "@lares/chat-ui/native";
import { analyticsScreen } from "@lares/core";
import { bestEffort } from "@lares/logging/best-effort";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { useLingui } from "@lingui/react/macro";
import { QueryClientProvider } from "@tanstack/react-query";
import { DarkTheme, Stack, ThemeProvider, usePathname, useRouter } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Platform, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import type { SharedValue } from "react-native-reanimated";
import { useSharedValue } from "react-native-reanimated";
import { CodeCopyButton } from "../components/messages/code-copy-button";
import { MermaidDiagram } from "../components/messages/mermaid-diagram";
import { MessageMenuHost } from "../components/messages/message-action-menu";
import { MessageActionSheetHost } from "../components/messages/message-action-sheet-host";
import { floatingHeaderOptions, glassHeaderOptions } from "../components/native/glass-title";
import { NativeSymbol } from "../components/native/native-symbol";
import { chatRouteHeader } from "../components/thread/header/chat-route-header";
import { AppErrorBoundary } from "../components/ui/app-error-boundary";
import {
  currentApiBase,
  rpc,
  selectedSpaceId,
  subscribeAiConsentGranted,
  subscribeApiBase,
  subscribeSessionRejected,
} from "../lib/api/api";
import { loadApiBase } from "../lib/api/api-server";
import { installClientUpdates, watchForegroundUpdates } from "../lib/api/client-update";
import {
  currentReadySessionGeneration,
  loadSessionToken,
  registerSessionDiskCache,
  subscribeSessionGeneration,
} from "../lib/api/session";
import { loadAppearancePreference, mobileTokens } from "../lib/appearance/appearance";
import { capTextScaling } from "../lib/appearance/text-scale";
import { replaceWithSignIn } from "../lib/auth/auth-routing";
import { AvatarScreenFocus } from "../lib/bots/avatar-life";
import { loadComposerEnterToSendPreference } from "../lib/composer/composer-enter-to-send-preference";
import { bootstrapI18n, refreshDeviceDateFormat } from "../lib/i18n/i18n";
import { clearSavedChats } from "../lib/inbox/saved-chats";
import { ThreadDockHeightContext } from "../lib/layout/content-bottom-inset";
import { loadLinkFavicon } from "../lib/messages/link-favicons";
import { OpenPageContext } from "../lib/messages/message-mentions";
import { loadHapticsPreference } from "../lib/native/haptics";
import { native, useMobileTokens, useResolvedAppearance } from "../lib/native/native";
import { useNavigatorMounted } from "../lib/navigation/navigator-mounted";
import { registerNotificationCategories } from "../lib/notifications/actions/register-notification-actions";
import { clearAppBadge } from "../lib/notifications/app-badge";
import {
  configureForegroundNotifications,
  resumeLiveNotifications,
} from "../lib/notifications/live-notifications";
import { useNotificationResponses } from "../lib/notifications/open-notification";
import { usePushRegistration } from "../lib/notifications/use-push-registration";
import { subscribeAppState } from "../lib/platform/app-foreground";
import { setMobileMonitoringScreen } from "../lib/platform/monitoring";
import {
  completeMobileStartup,
  markMobileStartupMounted,
  trackMobileStartup,
} from "../lib/platform/startup";
import {
  getCachedRemoteImagesEnabled,
  loadRemoteImagesPreference,
  subscribeRemoteImages,
} from "../lib/preferences/remote-images-preference";
import { loadResponseStreamingPreference } from "../lib/preferences/response-streaming";
import { clearQueries, queryClient, resetRpcQueries } from "../lib/query/query";
import { clearSavedReads, keepSavedReads } from "../lib/query/saved-reads";
import {
  loadTrustedLinkSites,
  trustLinkSite,
  useTrustedLinkSites,
} from "../lib/settings/trusted-link-sites";
import { startUnsentSends } from "../lib/thread/send/unsent-sends";

// Before anything renders: text grows with the iOS text size only up to a fixed maximum.
capTextScaling();
configureForegroundNotifications();
registerSessionDiskCache(clearSavedChats);
registerSessionDiskCache(clearQueries);
keepSavedReads(queryClient);
registerSessionDiskCache(clearSavedReads);
subscribeAiConsentGranted(() => void resetRpcQueries("aiConsent/status"));
installClientUpdates();
registerSessionDiskCache(() => void clearAppBadge());
// Keep the splash up until the saved appearance applies, so the first frame isn't in the OS scheme.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

function LinkGlobe() {
  const tokens = useMobileTokens();
  return (
    <NativeSymbol ios="globe" android="globe-outline" size={16} color={tokens.mutedForeground} />
  );
}

function ChatContentProviders({
  loadRemoteImages,
  threadDockHeight,
  children,
}: {
  loadRemoteImages: boolean;
  threadDockHeight: SharedValue<number>;
  children: ReactNode;
}) {
  const { t } = useLingui();
  const endpoint = useSyncExternalStore(subscribeApiBase, currentApiBase, currentApiBase);
  const linkFavicons = useMemo<LinkFavicons>(
    () => ({ endpoint, load: (origin) => loadLinkFavicon(origin, endpoint), globe: <LinkGlobe /> }),
    [endpoint],
  );
  const session = useSyncExternalStore(subscribeSessionGeneration, currentReadySessionGeneration);
  const trustedSites = useTrustedLinkSites();
  const router = useRouter();
  const openPage = useCallback(
    (pageId: string) => router.push({ pathname: "/page", params: { pageId } }),
    [router],
  );
  useEffect(() => {
    void loadTrustedLinkSites().catch(() => undefined);
  }, [endpoint, session]);
  return (
    <MarkdownLinkPromptProvider
      appOrigin={endpoint}
      copy={{
        title: t`Open external link?`,
        cancel: t`Cancel`,
        open: t`Open`,
        alwaysOpen: (site) => t`Always open ${site}`,
      }}
      trustedSites={trustedSites}
      trustSite={trustLinkSite}
    >
      <RemoteImagesContext.Provider value={loadRemoteImages}>
        <LinkFaviconsContext.Provider value={linkFavicons}>
          <MermaidDiagramContext.Provider value={MermaidDiagram}>
            <CodeCopyButtonContext.Provider value={CodeCopyButton}>
              <ThreadDockHeightContext.Provider value={threadDockHeight}>
                <OpenPageContext.Provider value={openPage}>{children}</OpenPageContext.Provider>
              </ThreadDockHeightContext.Provider>
            </CodeCopyButtonContext.Provider>
          </MermaidDiagramContext.Provider>
        </LinkFaviconsContext.Provider>
      </RemoteImagesContext.Provider>
    </MarkdownLinkPromptProvider>
  );
}

export const unstable_settings = { anchor: "index" };

function LayoutContent() {
  const threadDockHeight = useSharedValue(0);
  const { t } = useLingui();
  const [ready, setReady] = useState(false);
  useNavigatorMounted(ready);
  useNotificationResponses(ready);
  usePushRegistration(ready);
  const screen = analyticsScreen(usePathname());
  useEffect(() => setMobileMonitoringScreen(screen), [screen]);
  useEffect(() => {
    const surface = Platform.OS;
    if (!ready || !screen || (surface !== "ios" && surface !== "android")) return;
    let active = true;
    void loadSessionToken()
      .then((token) => {
        if (active && token)
          return rpc("analytics/screen", { screen, surface }, { skipSpaceAuthRecovery: true });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [ready, screen]);
  const [appearanceReady, setAppearanceReady] = useState(false);
  const resolved = useResolvedAppearance();
  const loadRemoteImages = useSyncExternalStore(
    subscribeRemoteImages,
    getCachedRemoteImagesEnabled,
    () => false,
  );
  const navigationTheme = useMemo(() => {
    const tokens = mobileTokens();
    return {
      ...DarkTheme,
      dark: resolved === "dark",
      colors: {
        ...DarkTheme.colors,
        background: tokens.background,
        card: tokens.background,
        text: tokens.foreground,
        border: tokens.border,
        primary: tokens.primary,
        notification: tokens.foreground,
      },
    };
  }, [resolved]);

  useEffect(() => {
    if (appearanceReady && ready)
      void SplashScreen.hideAsync()
        .then(completeMobileStartup)
        .catch(() => undefined);
  }, [appearanceReady, ready]);

  useEffect(() => {
    if (!ready) return;
    // A session revoked or expired on the server ends here, from whichever screen noticed it.
    return subscribeSessionRejected(() => replaceWithSignIn());
  }, [ready]);

  useEffect(() => {
    if (!ready) return;
    return startUnsentSends();
  }, [ready]);

  useEffect(() => watchForegroundUpdates(), []);

  // Named in the app's language, so again when that changes.
  useEffect(() => {
    if (ready) void bestEffort("notification buttons", registerNotificationCategories());
  }, [ready, t]);

  useEffect(
    () =>
      subscribeAppState((state) => {
        if (state === "active") void refreshDeviceDateFormat();
      }),
    [],
  );

  useEffect(() => {
    markMobileStartupMounted();
    void loadHapticsPreference();
    void Promise.all([
      Promise.all([
        trackMobileStartup("server", loadApiBase()),
        trackMobileStartup("appearance", loadAppearancePreference()).finally(() =>
          setAppearanceReady(true),
        ),
        trackMobileStartup("streaming", loadResponseStreamingPreference()),
        trackMobileStartup("images", loadRemoteImagesPreference()),
        trackMobileStartup("enterToSend", loadComposerEnterToSendPreference()),
      ]).catch(() => undefined),
      trackMobileStartup("language", bootstrapI18n()).catch(() => undefined),
    ])
      .then(() => {
        // The native poller stores the locale its notification copy uses, so the
        // restart waits for the language to load rather than saving the default.
        // Notification restoration must not keep the native splash visible.
        void loadSessionToken()
          .then((token) =>
            resumeLiveNotifications(currentApiBase(), token, selectedSpaceId() ?? ""),
          )
          .catch(() => undefined);
      })
      .finally(() => setReady(true));
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
        {ready ? (
          <ChatContentProviders
            loadRemoteImages={loadRemoteImages}
            threadDockHeight={threadDockHeight}
          >
            <ThemeProvider value={navigationTheme}>
              <StatusBar style={resolved === "light" ? "dark" : "light"} />
              <Stack
                screenLayout={({ navigation, children }) => (
                  <AvatarScreenFocus navigation={navigation}>{children}</AvatarScreenFocus>
                )}
                screenOptions={{
                  headerStyle: { backgroundColor: navigationTheme.colors.background },
                  ...floatingHeaderOptions(),
                  headerTintColor: navigationTheme.colors.text,
                  headerShadowVisible: false,
                  headerBackButtonDisplayMode: "minimal",
                  contentStyle: { backgroundColor: String(native.page) },
                }}
              >
                <Stack.Screen name="index" options={{ title: t`Chats` }} />
                <Stack.Screen name="sign-in" options={{ headerShown: false }} />
                <Stack.Screen
                  name="server"
                  options={{
                    title: t`Server`,
                    // Android formSheet hides the header Save action.
                    presentation: Platform.OS === "ios" ? "formSheet" : "card",
                    sheetAllowedDetents: [0.6, 1],
                    sheetGrabberVisible: true,
                  }}
                />
                <Stack.Screen
                  name="pair"
                  options={{
                    title: t`Pair with computer`,
                    presentation: Platform.OS === "ios" ? "formSheet" : "card",
                    // Full height: the camera would push the paste button off a half sheet.
                    sheetAllowedDetents: [1],
                    sheetGrabberVisible: true,
                  }}
                />
                <Stack.Screen
                  name="new-chat"
                  options={{ title: t`New chat`, presentation: "modal" }}
                />
                <Stack.Screen name="new-bot" options={{ title: t`New bot` }} />
                <Stack.Screen
                  name="thread"
                  options={({ route }) => ({
                    title: t`Thread`,
                    ...chatRouteHeader(route),
                  })}
                />
                <Stack.Screen
                  name="group-thread"
                  options={({ route }) => ({
                    title: t`Group`,
                    ...chatRouteHeader(route),
                  })}
                />
                <Stack.Screen name="artifact" options={{ title: t`File` }} />
                <Stack.Screen
                  name="page"
                  options={{ headerShown: false, presentation: "fullScreenModal" }}
                />
                <Stack.Screen
                  name="image"
                  options={{
                    headerShown: false,
                    presentation: "transparentModal",
                    contentStyle: { backgroundColor: "transparent" },
                    animation: "fade",
                  }}
                />
                <Stack.Screen name="settings" options={glassHeaderOptions(t`Settings`)} />
                <Stack.Screen name="language" options={glassHeaderOptions(t`Language`)} />
                <Stack.Screen
                  name="ai-data-sharing"
                  options={glassHeaderOptions(t`AI data sharing`)}
                />
              </Stack>
              <MessageMenuHost />
              <MessageActionSheetHost />
            </ThemeProvider>
          </ChatContentProviders>
        ) : (
          <View style={{ flex: 1, backgroundColor: String(native.page) }} />
        )}
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

export default function Layout() {
  return (
    <I18nProvider i18n={i18n}>
      <AppErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <LayoutContent />
        </QueryClientProvider>
      </AppErrorBoundary>
    </I18nProvider>
  );
}
