import type { TableBlock } from "@lares/contracts";
import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import type { ArtifactTarget } from "../pages/artifact-open";
import { useEventListener } from "../use-event-listener";
import { workspaceAppAt } from "../workspace-app-path";

/** Something opened from the chat, shown in the panel beside it. */
export type SideView =
  | { kind: "block"; block: TableBlock }
  | { kind: "table"; tableId: string }
  | {
      kind: "file";
      target: ArtifactTarget;
      artifactId: string;
      name: string;
      mimeType: string;
      size: number;
    };

type SideViewState = {
  view: SideView | null;
  expanded: boolean;
  open: (view: SideView) => void;
  close: () => void;
  toggleExpanded: () => void;
};

const SideViewContext = createContext<SideViewState | null>(null);

/** Null where there is no panel beside the content, such as a chat shown in an overlay. */
export function useSideView() {
  return useContext(SideViewContext);
}

export function SideViewProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ view: SideView | null; expanded: boolean }>({
    view: null,
    expanded: false,
  });
  // Another chat is another place; what was open beside the last one does not follow.
  const { pathname } = useLocation();
  useEffect(() => setState({ view: null, expanded: false }), [pathname]);
  const actions = useMemo(
    () => ({
      open: (view: SideView) => setState((current) => ({ view, expanded: current.expanded })),
      close: () => setState({ view: null, expanded: false }),
      toggleExpanded: () => setState((current) => ({ ...current, expanded: !current.expanded })),
    }),
    [],
  );
  const value = useMemo(() => ({ ...state, ...actions }), [state, actions]);
  // A link to one of your tables opens beside the chat; a modified click still opens a tab.
  useEventListener(
    document,
    "click",
    (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      // On an app's own page a table link moves through that app.
      if (workspaceAppAt(window.location.pathname)) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.("a[href]");
      const tableId = anchor
        ? linkedTableId(anchor.getAttribute("href") ?? "", window.location.origin)
        : null;
      if (!tableId) return;
      event.preventDefault();
      event.stopPropagation();
      actions.open({ kind: "table", tableId });
    },
    true,
  );
  return <SideViewContext.Provider value={value}>{children}</SideViewContext.Provider>;
}

/** The table a link into the app's Tables points at, or null for any other link. */
export function linkedTableId(href: string, origin: string): string | null {
  let url: URL;
  try {
    url = new URL(href, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  const match = /^\/app\/tables\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname);
  return match?.[1] ?? null;
}
