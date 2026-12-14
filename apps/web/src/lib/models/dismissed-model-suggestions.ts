import { createStoredPreference } from "../preferences/stored-preference";

/** Pair keys (`current>suggested`) of local model suggestions the person dismissed on this device. */
export const dismissedModelSuggestions = createStoredPreference<readonly string[]>({
  key: "lares.dismissedModelSuggestions",
  parse: (raw) => {
    try {
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((key) => typeof key === "string") : [];
    } catch {
      return [];
    }
  },
  serialize: (keys) => (keys.length > 0 ? JSON.stringify(keys) : null),
});

export function dismissModelSuggestion(key: string): void {
  const keys = dismissedModelSuggestions.get();
  if (!keys.includes(key)) dismissedModelSuggestions.set([...keys, key]);
}
