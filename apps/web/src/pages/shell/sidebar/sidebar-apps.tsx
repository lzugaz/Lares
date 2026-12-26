import type { WorkspaceAppDescriptor, WorkspaceAppId } from "@lares/contracts";
import { workspaceAppLabel } from "@lares/i18n/workspace-apps";
import { cn } from "@lares/ui-web";
import { useLingui } from "@lingui/react/macro";
import type { LucideIcon } from "lucide-react";
import { Calendar, Mail, Sheet, SquareKanban, Table2 } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { IconTooltip } from "../../../components/IconTooltip";
import { workspaceAppAt } from "../../../lib/workspace-app-path";
import { ActivitySection } from "../../space/ActivityList";

const ICONS: Record<WorkspaceAppId, LucideIcon> = {
  mail: Mail,
  calendar: Calendar,
  board: SquareKanban,
  collections: Table2,
  tables: Sheet,
};

/** The enabled workspace apps, listed like chats: each opens beside the sidebar. */
export function SidebarApps({
  apps,
  mini,
  toggledSections,
  onToggleSection,
  onOpen,
}: {
  apps: readonly WorkspaceAppDescriptor[];
  mini: boolean;
  toggledSections: ReadonlySet<string>;
  onToggleSection: (key: string) => void;
  onOpen: () => void;
}) {
  const { t } = useLingui();
  const openApp = workspaceAppAt(useLocation().pathname);
  if (!apps.length) return null;
  const rows = apps.map((app) => {
    const id = app.id as WorkspaceAppId;
    const Icon = ICONS[id];
    const label = workspaceAppLabel(id);
    const row = (
      <Link
        key={app.id}
        to={app.webPath}
        onClick={onOpen}
        aria-label={mini ? label : undefined}
        aria-current={openApp?.id === app.id ? "page" : undefined}
        className={cn(
          "app-no-drag flex items-center rounded-xl text-body-sm font-medium text-foreground",
          mini ? "mx-auto size-12 justify-center" : "w-full gap-3 px-2.5 py-2",
          openApp?.id === app.id ? "bg-sidebar-accent" : "hover:bg-accent",
        )}
      >
        <span className="grid size-7 shrink-0 place-items-center text-muted-foreground">
          <Icon className="size-4.5" strokeWidth={1.75} aria-hidden="true" />
        </span>
        {mini ? null : <span className="min-w-0 truncate">{label}</span>}
      </Link>
    );
    return mini ? (
      <IconTooltip key={app.id} label={label} side="inline-end">
        {row}
      </IconTooltip>
    ) : (
      row
    );
  });
  return (
    <nav
      data-testid="sidebar-apps"
      aria-label={t`Apps`}
      className={mini ? "mb-1 border-b border-sidebar-border pb-2" : "mb-1"}
    >
      {mini ? (
        rows
      ) : (
        <ActivitySection
          title={t`Apps`}
          count={apps.length}
          open={!toggledSections.has("apps")}
          onToggle={() => onToggleSection("apps")}
        >
          {rows}
        </ActivitySection>
      )}
    </nav>
  );
}
