// Download links point at the releases page; once the latest release is known they fetch its installer directly.
const RELEASES = "https://github.com/lzugaz/Lares/releases/latest";
const LATEST_API = "https://api.github.com/repos/lzugaz/Lares/releases/latest";

type Release = { assets?: { name: string; browser_download_url: string }[] };

export async function linkMacDownload() {
  const links = document.querySelectorAll<HTMLAnchorElement>(`a[href="${RELEASES}"]`);
  if (!links.length) return;
  try {
    const res = await fetch(LATEST_API, { headers: { Accept: "application/vnd.github+json" } });
    if (!res.ok) return;
    const release = (await res.json()) as Release;
    // The installer package puts Lares in Applications by itself; older releases only have the disk image.
    const file =
      release.assets?.find((asset) => asset.name.endsWith(".pkg")) ??
      release.assets?.find((asset) => asset.name.endsWith(".dmg"));
    if (!file) return;
    for (const link of links) link.href = file.browser_download_url;
  } catch {
    // Offline or rate limited: the links still open the releases page.
  }
}
