// No imports: scripts/build-store.mjs reads this too.
export interface ScreenDriverRelease {
  url: string;
  sha256: string;
  /** The archive member that is the driver, and its own checksum. */
  driver: string;
  driverSha256: string;
}

/** The one driver release each platform runs. Changing one is a reviewed edit to its pin. */
export const SCREEN_DRIVER_RELEASES = {
  darwin: {
    url: "https://github.com/trycua/cua/releases/download/cua-driver-rs-v0.38.0/cua-driver-rs-0.38.0-darwin-universal-binary.tar.gz",
    sha256: "2bb8dc4a7e69185ffd04c4a9c0eab590bd2c54b72c2c1be13ab675be4f487732",
    driver: "cua-driver",
    driverSha256: "92067848d0eeb9de76929fbd06a137af801b0ff6caedbb3109bd7a6cc84a1f9f",
  },
  // The desktop ships for x64 Windows only; Windows on Arm runs it, and this, emulated.
  win32: {
    url: "https://github.com/vercel-labs/agent-desktop/releases/download/v1.0.2/agent-desktop-v1.0.2-x86_64-pc-windows-msvc.tar.gz",
    sha256: "2186c76e7df197c0e67365e45d36d869f74714c56bb8a73817e2a66f3e18e222",
    driver: "agent-desktop.exe",
    driverSha256: "409e58cbdd6aed47e29771ffa60bc122a9843505a227af488cded85215943988",
  },
} satisfies Partial<Record<NodeJS.Platform, ScreenDriverRelease>>;
