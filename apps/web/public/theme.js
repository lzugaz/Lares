// Runs before first paint, as a file because the app's CSP blocks inline scripts.
(() => {
  // compat-shim(after v0.23.0): move settings stored under the former name to the current one.
  for (const read of [() => localStorage, () => sessionStorage]) {
    try {
      const storage = read();
      for (const name of Object.keys(storage)) {
        const match = /^rakazo([.:])(.*)$/s.exec(name);
        if (!match) continue;
        const current = `lares${match[1]}${match[2]}`;
        if (storage.getItem(current) === null)
          storage.setItem(current, storage.getItem(name) ?? "");
        storage.removeItem(name);
      }
    } catch {}
  }
  const key = "lares.uiAppearance";
  let preference = "system";
  try {
    const stored = localStorage.getItem(key);
    if (stored === "system" || stored === "light" || stored === "dark") preference = stored;
  } catch {}
  const systemLight =
    typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: light)").matches;
  const theme = preference === "system" ? (systemLight ? "light" : "dark") : preference;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "light" ? "#efebe3" : "#171513");
  // macOS draws regular text at 420 (see --font-weight-normal); iPads report a Mac platform too.
  const nav = typeof navigator === "object" ? navigator : undefined;
  if (nav && /^Mac/.test(nav.platform || "") && !(nav.maxTouchPoints > 1)) {
    document.documentElement.dataset.os = "mac";
  }
})();
