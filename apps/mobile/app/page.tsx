import { useNativeLinkConfirm } from "@lares/chat-ui/native";
import type { PageDetail } from "@lares/contracts";
import {
  pageCopyRequest,
  pageCopyResult,
  pageLinkRequest,
  pageSourceAnswer,
  pageSourceRequest,
} from "@lares/core";
import { webTokensForAppearance } from "@lares/ui-tokens";
import { useLingui } from "@lingui/react/macro";
import * as Clipboard from "expo-clipboard";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SandboxedHtmlPreview } from "../components/media/sandboxed-html-preview";
import { NativeActionButton } from "../components/native/native-action-button";
import { currentApiBase } from "../lib/api/api";
import { useSideInsets } from "../lib/layout/side-insets";
import { useMobileTokens, useResolvedAppearance } from "../lib/native/native";
import { HEADER_CONTROL_SIZE } from "../lib/native/native-controls";
import { PageLoadFailure } from "../lib/pages/page-load-failure";
import { createPageSourceReader } from "../lib/pages/page-source";
import {
  getLatestPage,
  pageActionAllowed,
  pageDocument,
  pageMessage,
  pageTapStart,
} from "../lib/pages/pages";

type Loaded =
  | { status: "loading" }
  | { status: "error"; error: unknown }
  | { status: "ready"; page: PageDetail; document: string };

/** A page full screen, to read: the page itself under a close button. */
export default function PageScreen() {
  const { pageId } = useLocalSearchParams<{ pageId: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const sideInsets = useSideInsets();
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const theme = useResolvedAppearance();
  // Pages paint the web palette's background; the screen around them matches it.
  const pageBackground = webTokensForAppearance(theme).background;
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  // iOS keeps the native glass button as it is; Android's bordered button becomes a card circle.
  const round =
    Platform.OS === "ios" ? undefined : [styles.round, { backgroundColor: tokens.card }];

  // The page's live sources end when it reloads or closes. A document that loads again (a theme
  // change too) is a new WebView, so it gets a reader of its own.
  const reading = useRef<AbortController | null>(null);
  const sources = useRef<ReturnType<typeof createPageSourceReader> | null>(null);
  const focusedOnce = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focusedOnce.current) setAttempt((count) => count + 1);
      focusedOnce.current = true;
      // A screen pushed over the page ends its live sources; focus reloads it.
      return () => reading.current?.abort();
    }, []),
  );
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    reading.current = controller;
    sources.current = null;
    // A tap on the page before it reloads is not one on the new page.
    tappedAt.current = null;
    setLoaded({ status: "loading" });
    void getLatestPage(pageId, { refresh: true })
      .then(async (page) => {
        const document = await pageDocument(
          currentApiBase(),
          { ...page, pageId: page.id },
          theme,
          t`This page couldn't be shown.`,
          { live: true, state: page.readerState },
        );
        if (!active) return;
        setLoaded({ status: "ready", page, document });
      })
      .catch((error: unknown) => {
        if (active) setLoaded({ status: "error", error });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [pageId, theme, t, attempt]);

  const openLink = useNativeLinkConfirm();
  // The app sees every touch on the WebView too (React Native's root handler, on iOS and Android),
  // and the page can't fake one.
  const tapStart = useRef<ReturnType<typeof pageTapStart>>(null);
  const tappedAt = useRef<number | null>(null);
  const receive = useCallback(
    (data: string, answer: (message: object) => void) => {
      const allowed = pageActionAllowed(tappedAt.current, Date.now());
      const message = pageMessage(data) as { type?: unknown; text?: unknown } | null;
      const page = loaded.status === "ready" ? loaded.page : null;
      const source = pageSourceRequest(message);
      if (source) {
        // Reads need no tap, and only this screen's own page is read: the page names the source.
        const signal = reading.current?.signal ?? AbortSignal.abort();
        if (!page || page.id !== pageId) {
          answer(pageSourceAnswer(source.id, { error: "failed" }));
          return;
        }
        sources.current ??= createPageSourceReader(page, signal);
        // `push` carries the readings made on the server's signals, to this page alone.
        const push = (result: Parameters<typeof pageSourceAnswer>[1]) =>
          answer(pageSourceAnswer(source.id, result));
        void sources.current(source.id, push).then(push);
        return;
      }
      if (!allowed) return;
      const url = pageLinkRequest(message);
      const copy = pageCopyRequest(message);
      if (!url && !copy) return;
      // One tap, one action: anything else the page asks for after it waits for the next tap.
      tappedAt.current = null;
      if (url) {
        openLink(url);
      } else if (copy) {
        void Clipboard.setStringAsync(copy.text)
          .catch(() => false)
          .then((ok) => answer(pageCopyResult(copy.id, ok !== false)));
      }
    },
    [openLink, loaded, pageId],
  );

  return (
    <View style={[styles.screen, { backgroundColor: pageBackground }, sideInsets]}>
      {loaded.status === "ready" ? (
        // The page starts below the round buttons; its own top padding keeps the title clear.
        <View
          style={[styles.screen, { paddingTop: insets.top + HEADER_CONTROL_SIZE }]}
          onTouchStart={({ nativeEvent }) => {
            // A second finger makes it a pinch.
            const { pageX, pageY, touches } = nativeEvent;
            tapStart.current = touches.length === 1 ? { pageX, pageY } : null;
          }}
          onTouchMove={({ nativeEvent }) => {
            tapStart.current = pageTapStart(tapStart.current, nativeEvent);
          }}
          onTouchEnd={({ nativeEvent }) => {
            if (pageTapStart(tapStart.current, nativeEvent)) tappedAt.current = Date.now();
          }}
          onTouchCancel={() => {
            tapStart.current = null;
          }}
        >
          <SandboxedHtmlPreview
            html={loaded.document}
            background={pageBackground}
            onMessage={receive}
          />
        </View>
      ) : loaded.status === "error" ? (
        <View style={styles.center}>
          <PageLoadFailure
            error={loaded.error}
            fallback={t`Could not load this page.`}
            gone={t`This page isn't available`}
            onRetry={() => setAttempt((count) => count + 1)}
          />
        </View>
      ) : (
        <View style={styles.center}>
          <ActivityIndicator color={tokens.mutedForeground} />
        </View>
      )}
      <View pointerEvents="box-none" style={[styles.controls, { top: insets.top + 6 }, sideInsets]}>
        <NativeActionButton
          accessibilityLabel={t`Close`}
          icon={{ ios: "xmark", android: "close", size: 20 }}
          prominence="secondary"
          style={round}
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  controls: {
    position: "absolute",
    left: 12,
    right: 12,
    flexDirection: "row",
    justifyContent: "flex-start",
  },
  round: {
    width: HEADER_CONTROL_SIZE,
    minHeight: HEADER_CONTROL_SIZE,
    borderRadius: HEADER_CONTROL_SIZE / 2,
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
});
