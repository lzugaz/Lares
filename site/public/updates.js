// The page is built when a version is written up, which is before it is released. This shows each
// version once people can download it, without building the page again.
(async () => {
  try {
    const res = await fetch("https://api.github.com/repos/lzugaz/Lares/releases/latest");
    if (!res.ok) return;
    const latest = (await res.json()).tag_name.replace(/^v/, "");
    for (const item of document.querySelectorAll("[data-version]")) {
      item.hidden = item.dataset.version.localeCompare(latest, "en", { numeric: true }) > 0;
    }
  } catch {
    // Offline or rate limited: the page stays as it was built.
  }
})();
