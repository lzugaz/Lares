import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FORM_COLUMN_WIDTH } from "../../lib/layout/adaptive-layout";
import { useMobileTokens } from "../../lib/native/native";
import { NativeActionButton } from "../native/native-action-button";

/**
 * The first screen while the phone knows no server: Lares runs on the person's own computer.
 * `disconnected` is for a paired phone whose pairing has ended.
 */
export function ConnectComputer({ disconnected = false }: { disconnected?: boolean }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const router = useRouter();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
      <View
        style={{
          flex: 1,
          justifyContent: "center",
          alignSelf: "center",
          width: "100%",
          maxWidth: FORM_COLUMN_WIDTH,
          padding: 24,
          gap: 28,
        }}
      >
        <View style={{ gap: 8 }}>
          <Text
            accessibilityRole="header"
            style={{
              color: tokens.foreground,
              fontSize: 32,
              fontWeight: "500",
              textAlign: "center",
            }}
          >
            {disconnected ? t`Pair again` : t`Welcome to Lares`}
          </Text>
          <Text style={{ color: tokens.mutedForeground, fontSize: 15, textAlign: "center" }}>
            {disconnected
              ? t`This phone is no longer connected to your computer.`
              : t`Your team of AI bots`}
          </Text>
        </View>
        <View style={{ gap: 12 }}>
          <NativeActionButton label={t`Pair with computer`} onPress={() => router.push("/pair")} />
          <NativeActionButton
            label={t`Use a custom server`}
            onPress={() => router.push("/server")}
            prominence="plain"
          />
        </View>
      </View>
    </SafeAreaView>
  );
}
