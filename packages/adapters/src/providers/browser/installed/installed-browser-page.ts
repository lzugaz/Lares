/** Scripts run in the page. This code is compiled without the DOM's types, so each names what it reads. */

/**
 * What a password, card, code or dotted field holds, in this frame and its shadow roots: as typed,
 * and as an accessibility snapshot prints it.
 */
export const PRIVATE_FIELD_VALUES = `(() => {
  const found = [];
  const visit = (root) => {
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) visit(el.shadowRoot);
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) || !el.value) continue;
      const naming = [el.name, el.id, el.autocomplete, el.placeholder, el.getAttribute("aria-label")].join(" ");
      const dotted = getComputedStyle(el).webkitTextSecurity;
      if (
        el.type === "password" ||
        (dotted && dotted !== "none") ||
        /\\bcc-|card|cvv|cvc|csc|security.?code|one-time-code|iban|passw/i.test(naming) ||
        /^(?:\\d[ -]?){13,19}$/.test(el.value.trim())
      )
        found.push(el.value, el.value.trim(), el.value.replace(/\\s+/g, " ").trim());
    }
  };
  visit(document);
  return found;
})()`;

export const PAGE_TEXT = `(document.body ? document.body.innerText : "").slice(0, 200000)`;

interface PageField {
  tagName: string;
  type?: string;
  isContentEditable?: boolean;
  options?: ArrayLike<{ label: string; value: string }>;
}

/** What kind of field an element is: a dropdown, one line, several lines, or none. */
export function fieldKind(el: unknown): "select" | "lines" | "line" | null {
  const { tagName, type, isContentEditable } = el as PageField;
  if (tagName === "SELECT") return "select";
  if (tagName === "TEXTAREA" || isContentEditable) return "lines";
  if (tagName !== "INPUT") return null;
  return /^(?:checkbox|radio|file|submit|button|image|reset|hidden)$/.test(type ?? "")
    ? null
    : "line";
}

/** The place of the dropdown option with this label or value, or -1. */
export function optionIndex(el: unknown, text: string): number {
  const options = Array.from((el as PageField).options ?? []).map(({ label, value }) => ({
    label: label.replace(/\s+/g, " ").trim(),
    value,
  }));
  const label = options.findIndex((option) => option.label === text);
  if (label >= 0) return label;
  const value = options.findIndex((option) => option.value === text);
  if (value >= 0) return value;
  return options.findIndex((option) => option.label.toLowerCase() === text.toLowerCase());
}
