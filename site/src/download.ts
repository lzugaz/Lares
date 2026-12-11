// Download links point at the releases page; once the latest release is known they fetch its installer directly.
const LATEST_API = "https://api.github.com/repos/lzugaz/Lares/releases/latest";

type Release = { assets?: { name: string; browser_download_url: string }[] };

// Put the visitor's platform first. Both buttons stay visible, and the corner link follows the platform.
function detectWindows() {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform ?? navigator.platform ?? "";
  const isWindows = /win/i.test(platform) || /Windows NT/i.test(navigator.userAgent);
  if (!isWindows) return;
  document.documentElement.dataset.os = "windows";
  const cta = document.querySelector<HTMLAnchorElement>("#ctaLink");
  const label = cta?.querySelector("span");
  if (cta && label) {
    cta.dataset.dl = "win";
    label.textContent = "Download for Windows";
  }
}

export async function linkDownloads() {
  detectWindows();
  try {
    const res = await fetch(LATEST_API, { headers: { Accept: "application/vnd.github+json" } });
    if (!res.ok) return;
    const release = (await res.json()) as Release;
    const assets = release.assets ?? [];
    // The installer package puts Lares in Applications by itself; older releases only have the disk image.
    const mac =
      assets.find((asset) => asset.name.endsWith(".pkg")) ??
      assets.find((asset) => asset.name.endsWith(".dmg"));
    // The Windows asset is named Lares-Setup-<version>.exe, so find it by pattern instead of building the URL.
    const win = assets.find((asset) => /^Lares-Setup-.+\.exe$/.test(asset.name));
    for (const [kind, file] of [
      ["mac", mac],
      ["win", win],
    ] as const) {
      if (!file) continue;
      for (const link of document.querySelectorAll<HTMLAnchorElement>(`a[data-dl="${kind}"]`)) {
        link.href = file.browser_download_url;
      }
    }
  } catch {
    // Offline or rate limited: the links still open the releases page.
  }
}
