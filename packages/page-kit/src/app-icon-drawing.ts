import type { LucideIcon } from "lucide-react";
import { DEFAULT_ICON } from "./app-icon.js";
import { isPageIcon } from "./icon-names.js";

/**
 * The drawing for a page icon name on a server. Lucide loads on the first icon drawn, so a server
 * process does not hold every drawing from its start.
 */
export async function pageIconDrawing(name: unknown): Promise<LucideIcon> {
  const icon = isPageIcon(name) ? name : DEFAULT_ICON;
  const exported = icon.replace(/(?:^|-)(\w)/g, (_, letter: string) => letter.toUpperCase());
  const lucide = await import("lucide-react");
  return lucide[exported as keyof typeof lucide] as LucideIcon;
}
