import type { PairingComputer } from "@lares/contracts";
import {
  parsePairingComputer,
  parsePhonePairingParams,
  parsePhonePairingUrl,
} from "@lares/contracts";
import { bestEffort } from "@lares/logging/best-effort";
import { useLingui } from "@lingui/react/macro";
import { useCameraPermissions } from "expo-camera";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { NativeActionButton } from "../components/native/native-action-button";
import { cancelHeaderOptions } from "../components/native/sheet-header";
import { PairingScanner } from "../components/pairing/pairing-scanner";
import { displaySavedServer } from "../lib/api/endpoint";
import { errorText } from "../lib/api/user-error";
import { pairWithDesktopServer } from "../lib/auth/phone-pairing";
import { useSideInsets } from "../lib/layout/side-insets";
import { announceToScreenReader } from "../lib/native/announce";
import { useMobileTokens } from "../lib/native/native";
import { useSave } from "../lib/query/query";
import { confirmUnsentSendLoss } from "../lib/thread/send/unsent-send-warning";

function singleParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function defaultPhoneDeviceName(): string {
  if (Platform.OS === "ios") return Platform.isPad ? "iPad" : "iPhone";
  if (Platform.OS === "android") return "Android";
  return "Phone";
}

export default function PairScreen() {
  const sideInsets = useSideInsets();
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const router = useRouter();
  const params = useLocalSearchParams<{
    server?: string | string[];
    code?: string | string[];
    relay?: string | string[];
    key?: string | string[];
    secret?: string | string[];
    lan?: string | string[];
  }>();
  const linkServer = singleParam(params.server);
  const linkCode = singleParam(params.code);
  const fromLink = Boolean(linkServer || linkCode);

  const [pastedLink, setPastedLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const active = useRef(true);
  const pairingAbort = useRef<AbortController | null>(null);

  // Scanning comes first; pasting is chosen, or all that is left without a camera.
  const [permission, requestPermission] = useCameraPermissions();
  const [pasting, setPasting] = useState(false);
  const [noCamera, setNoCamera] = useState(false);
  const askCamera = !fromLink && permission?.status === "undetermined";
  useEffect(() => {
    if (askCamera) void bestEffort("ask for the camera", requestPermission());
  }, [askCamera]);
  const denied = permission?.status === "denied";
  const paste = pasting || denied || noCamera;

  useEffect(() => {
    return () => {
      active.current = false;
      pairingAbort.current?.abort();
    };
  }, []);

  function close() {
    if (!active.current) return;
    active.current = false;
    pairingAbort.current?.abort();
    if (router.canGoBack()) router.back();
    else router.replace("/sign-in");
  }

  function fail(message: string) {
    setError(message);
    announceToScreenReader(message);
  }

  const linkRelay = singleParam(params.relay);
  const linkComputer = linkRelay
    ? parsePairingComputer({
        server: linkServer,
        relay: linkRelay,
        key: singleParam(params.key),
        secret: singleParam(params.secret),
        lan: [params.lan ?? []].flat(),
      })
    : null;
  const linkResult = () => {
    const result = parsePhonePairingParams(linkServer, linkCode);
    if (!result.ok || !linkRelay) return result;
    return linkComputer
      ? { ...result, computer: linkComputer }
      : ({ ok: false, reason: "invalid-url" } as const);
  };
  const parsed = fromLink
    ? linkResult()
    : pastedLink.trim()
      ? parsePhonePairingUrl(pastedLink)
      : null;
  const parsedReasonError =
    parsed && !parsed.ok
      ? parsed.reason === "insecure-http"
        ? t`Public servers need https://. HTTP only works on your local network.`
        : parsed.reason === "invalid-code"
          ? t`This pairing code is invalid. Create a new one on your computer.`
          : t`That doesn’t look like a Lares pairing link.`
      : null;

  const connect = useSave({
    save: async (target: { server: string; code: string; computer?: PairingComputer }) => {
      setError(null);
      if (!(await confirmUnsentSendLoss("server-switch"))) {
        return false;
      }
      if (!active.current) return false;
      const controller = new AbortController();
      pairingAbort.current = controller;
      try {
        await pairWithDesktopServer({
          server: target.server,
          code: target.code,
          computer: target.computer,
          deviceName: defaultPhoneDeviceName(),
          signal: controller.signal,
        });
      } catch (err) {
        if (active.current) fail(errorText(err, t`Could not pair with that computer`));
        return;
      } finally {
        if (pairingAbort.current === controller) pairingAbort.current = null;
      }
      if (!active.current) return;
      active.current = false;
      router.replace("/");
    },
  });
  const busy = connect.pending;

  const computer = parsed?.ok ? parsed.computer : undefined;
  const isPlainHttp = parsed?.ok ? parsed.server.startsWith("http://") : false;

  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: tokens.background }}>
      <Stack.Screen
        options={{
          title: t`Pair with computer`,
          ...cancelHeaderOptions(t`Cancel`, close),
        }}
      />
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView
          style={sideInsets}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            paddingHorizontal: 24,
            paddingTop: 16,
            paddingBottom: 24,
            gap: 16,
          }}
          keyboardShouldPersistTaps="handled"
        >
          {!fromLink ? (
            <Text style={{ color: tokens.mutedForeground, fontSize: 14, lineHeight: 20 }}>
              {t`In the Lares desktop app, open Settings → Computers → Phone access to scan the QR code or paste a pairing link below.`}
            </Text>
          ) : null}

          {!fromLink && !paste && permission?.granted && !pastedLink ? (
            <PairingScanner
              onLink={(link) => {
                setPastedLink(link);
                setError(null);
                announceToScreenReader(t`Code scanned`);
              }}
              onUnavailable={() => setNoCamera(true)}
            />
          ) : null}

          {!fromLink && denied ? (
            <View style={{ gap: 8 }}>
              <Text style={{ color: tokens.foreground, fontSize: 14, lineHeight: 20 }}>
                {t`Camera access is off.`}
              </Text>
              <NativeActionButton
                label={t`Open Settings`}
                prominence="secondary"
                size="compact"
                onPress={() => void bestEffort("open settings", Linking.openSettings())}
              />
            </View>
          ) : null}

          {!fromLink && paste ? (
            <TextInput
              testID="pairing-link-input"
              accessibilityLabel={t`Pairing link`}
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect={false}
              editable={!busy}
              onChangeText={(value) => {
                setPastedLink(value);
                setError(null);
              }}
              onSubmitEditing={() => {
                if (parsed?.ok) connect.run(parsed);
              }}
              placeholder="lares://pair?…"
              placeholderTextColor={tokens.mutedForeground}
              returnKeyType="go"
              style={{
                backgroundColor: tokens.muted,
                borderRadius: 13,
                padding: 16,
                color: tokens.foreground,
                fontSize: 16,
              }}
              value={pastedLink}
            />
          ) : null}

          {parsed?.ok ? (
            <View
              style={{
                backgroundColor: tokens.muted,
                borderRadius: 13,
                padding: 16,
                gap: 6,
              }}
            >
              <Text style={{ color: tokens.mutedForeground, fontSize: 13 }}>
                {computer
                  ? t`Encrypted end to end`
                  : isPlainHttp
                    ? t`Local network (HTTP)`
                    : t`Encrypted connection (HTTPS)`}
              </Text>
              <Text
                testID="pairing-server-address"
                selectable
                style={{ color: tokens.foreground, fontSize: 16, fontWeight: "500" }}
              >
                {displaySavedServer(parsed.server)}
              </Text>
              <Text style={{ color: tokens.mutedForeground, fontSize: 13, marginTop: 4 }}>
                {computer
                  ? t`Works from anywhere while your computer is awake.`
                  : isPlainHttp
                    ? t`Works while this phone is on the same Wi-Fi network as your computer.`
                    : t`Connects to your computer over HTTPS.`}
              </Text>
            </View>
          ) : null}

          {(error ?? parsedReasonError) ? (
            <Text accessibilityRole="alert" style={{ color: tokens.destructive, fontSize: 14 }}>
              {error ?? parsedReasonError}
            </Text>
          ) : null}

          {paste || parsed ? (
            <NativeActionButton
              disabled={busy || !parsed?.ok}
              label={busy ? t`Connecting…` : t`Connect`}
              onPress={() => {
                if (parsed?.ok) connect.run(parsed);
              }}
            />
          ) : null}

          {!fromLink && !denied && !noCamera ? (
            <NativeActionButton
              disabled={busy}
              label={paste || pastedLink ? t`Scan QR code` : t`Paste a link instead`}
              prominence="secondary"
              onPress={() => {
                const scan = paste || Boolean(pastedLink);
                setPasting(!scan);
                setPastedLink("");
                setError(null);
              }}
            />
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
