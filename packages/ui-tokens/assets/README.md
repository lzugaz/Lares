# App icon source

`Lares.icon` is the shared editable source for macOS and iOS, open in Apple's Icon Composer
with Xcode 26 or newer. Its one layer, `Assets/lares.png`, is the full 1024-pixel plaster tile:
the shrine in relief, lit from the top left, with a glossy wine flame, the way the website
carves it into plaster.

`pnpm --filter @rakazo/ui-tokens export:brand` draws that tile from `scripts/render-icon.ts`
(SVG lighting filters blended with sharp, so nothing is hand-painted) and writes every export:

- `Lares.icon/Assets/lares.png`: the source layer itself.
- `apps/desktop/assets/icon-macos.png`: pre-Tahoe 1024-pixel export, with Dock margins and shadow.
- `apps/desktop/assets/icon.png`, `icon.ico`: Windows and Linux.
- `apps/mobile/assets/icon.png`: opaque square for the generic/legacy icon.
- `apps/mobile/assets/adaptive-icon.png`: the relief alone on transparency, for Android's
  adaptive foreground; `icon-background.png` is plain plaster.
- `apps/mobile/assets/monochrome-icon.png`, `notification-icon.png`: white alpha silhouettes
  with the flame cut out.
- `apps/mobile/assets/splash-icon.png`, `app-mark.png`, `favicon.png`, and the web and
  marketing favicons, install icons and marks.

Under 64 pixels the relief shading blurs away, so favicons are drawn as a bolder outline of the
same shrine and flame (`renderSmall`). Android supplies its own mask; never bake Mac corners, a
rim, or an outer shadow into adaptive layers.

After exporting, run `pnpm exec tsx apps/www/src/marketing/scripts/render-og.mjs` to refresh the
marketing page social cards; set `CHROME_PATH` to a headless Chrome executable when
it is not available at the script's default location.

## App icon

The app ships one icon, `default` in `APP_ICONS`
(`packages/contracts/src/clients/app-icons.ts`). Run `pnpm --filter @rakazo/ui-tokens
export:app-icons` after `export:brand`: it writes the desktop Dock and taskbar files, the
180-pixel mobile image and the web thumbnail. Add an id to `APP_ICONS` and a source image here
to offer a choice again; the settings pickers return when there is more than one.

## Animated vector avatars

The animated Lares avatar uses SVG paths and gradients in the shared
`logo-avatar-art.ts` definition. Its contour is sampled from this canonical
source's alpha silhouette. The hands and lighting are simplified vector shapes;
the original photographic skin grain is intentionally not reproduced. No raster
body is embedded or loaded by the vector renderer. The canonical icon and its
platform exports remain unchanged.
