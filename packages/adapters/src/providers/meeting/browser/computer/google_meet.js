// Everything that depends on Google Meet's page. The recorder calls __laresMeet.read(botName) about
// once a second: it says where the meeting stands and which control to use next. It relies on roles,
// labels and visible wording in English, which the recorder asks Meet for.
(() => {
  if (window.__laresMeet) return;
  const shown = (element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
  };
  const labelOf = (element) =>
    (element.getAttribute("aria-label") || element.textContent || "").replace(/\s+/g, " ").trim();
  const all = (selector) => [...document.querySelectorAll(selector)].filter(shown);
  const button = (pattern) =>
    all('button, [role="button"]').find((element) => pattern.test(labelOf(element)));
  const field = (pattern) =>
    all("input, textarea").find((element) =>
      pattern.test(
        `${element.getAttribute("aria-label") || ""} ${element.getAttribute("placeholder") || ""}`,
      ),
    );
  const at = (element) => {
    element.scrollIntoView({ block: "center", inline: "center" });
    const box = element.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const says = (pattern) => pattern.test((document.body?.innerText || "").replace(/’/g, "'"));
  // Each person has a tile or a list row carrying their id. Unknown when the page shows none.
  const people = () => {
    const ids = new Set(
      [...document.querySelectorAll("[data-participant-id]")].map((element) =>
        element.getAttribute("data-participant-id"),
      ),
    );
    return ids.size || null;
  };

  window.__laresMeet = {
    read(botName) {
      if (location.hostname === "accounts.google.com") return { state: "signin" };
      if (
        location.pathname.startsWith("/sorry") ||
        document.querySelector('iframe[src*="recaptcha/api2/bframe"]')
      ) {
        return { state: "captcha" };
      }
      if (button(/leave call/i)) return { state: "joined", people: people() };
      if (says(/you've been removed|you were removed/i)) return { state: "removed" };
      if (
        says(
          /denied your request|you can't join this (video )?call|no one responded to your request/i,
        )
      ) {
        return { state: "refused" };
      }
      if (
        says(/you left the meeting|the call has ended|the meeting has ended|return to home screen/i)
      ) {
        return { state: "ended" };
      }
      if (
        says(
          /asking to join|please wait until a meeting host|someone (in the call )?(should|will) let you in/i,
        )
      ) {
        return { state: "waiting" };
      }
      const dismiss = button(/^(continue without (microphone|camera).*|got it|dismiss)$/i);
      if (dismiss) return { state: "lobby", click: at(dismiss) };
      const name = field(/your name/i);
      if (name && name.value !== botName)
        return { state: "lobby", type: { ...at(name), text: botName } };
      const device = button(/^turn off (microphone|camera)/i);
      if (device) return { state: "lobby", click: at(device) };
      const join = button(/^(ask to join|join now)$/i);
      // Without a name field Meet would join as a signed-in account, which a guest bot never has.
      if (join && name) return { state: "lobby", click: at(join), join: true };
      if (says(/sign in to (join|continue)|you need to sign in/i)) return { state: "signin" };
      return { state: "loading" };
    },
    /** The next step towards posting `line` in the meeting chat, or null where there is no chat. */
    chat(line) {
      const box = field(/send a message/i);
      if (box && !box.disabled) {
        return box.value === line
          ? { enter: true, done: true }
          : { type: { ...at(box), text: line } };
      }
      const open = button(/^chat with everyone/i);
      return open && !box ? { click: at(open) } : null;
    },
    leave() {
      const leave = button(/leave call/i);
      return leave ? { click: at(leave) } : null;
    },
  };
})();
