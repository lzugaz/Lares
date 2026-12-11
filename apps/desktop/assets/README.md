# Desktop icons

The shared editable source and export notes are in
[`packages/ui-tokens/assets`](../../../packages/ui-tokens/assets/README.md).

Mac packaging requires Xcode 26 or newer. Electron builder compiles `Rakazo.icon`
into `Assets.car` for Tahoe and generates `icon.icns` for older macOS versions.
`icon-macos.png` is the matching development export with Dock margins.

`icon.png` and `icon.ico` are matching orange exports for Linux and Windows.
Refresh them with `pnpm --filter @rakazo/ui-tokens export:brand`.

`background.png` and `background@2x.png` are the disk image window's backdrop (English only), rendered
from `dmg-background.svg` at 660 by 400 points. The icon positions in `package.json` (`build.dmg.contents`)
must match the two slots drawn in it.
