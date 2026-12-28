import { useLingui } from "@lingui/react/macro";
import { CameraView } from "expo-camera";
import { View } from "react-native";
import { scannedPairingLink } from "../../lib/auth/pairing-scan";
import { useMobileTokens } from "../../lib/native/native";

/** The camera, reading only Lares pairing codes. */
export function PairingScanner({
  onLink,
  onUnavailable,
}: {
  onLink: (link: string) => void;
  onUnavailable: () => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  return (
    <View
      accessible
      accessibilityLabel={t`QR code scanner`}
      style={{
        aspectRatio: 1,
        borderRadius: 13,
        overflow: "hidden",
        backgroundColor: tokens.muted,
      }}
    >
      <CameraView
        style={{ flex: 1 }}
        barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
        onBarcodeScanned={({ data }) => {
          const link = scannedPairingLink(data);
          if (link) onLink(link);
        }}
        onMountError={onUnavailable}
      />
    </View>
  );
}
