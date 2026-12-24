import { Button, SectionHeading } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { Maximize2, Minimize2, X } from "lucide-react";
import { IconTooltip } from "../../components/IconTooltip";
import { FilePreview } from "../../components/messages/ArtifactFileCard";
import { selectFilePreviewContents } from "../../lib/pages/file-preview-selection";
import type { SideView } from "../../lib/side-view/side-view";
import { useSideView } from "../../lib/side-view/side-view";
import { TablesPage } from "../space/Tables";
import { TableBlockView } from "./chat/table-block";

/** Full view and Close, for whatever is open beside the chat. */
function Controls() {
  const { t } = useLingui();
  const sideView = useSideView();
  if (!sideView) return null;
  const resize = sideView.expanded ? t`Exit full view` : t`Full view`;
  return (
    <div className="flex shrink-0 items-center">
      {/* A narrow window already gives the panel its whole width. */}
      <span className="max-md:hidden">
        <IconTooltip label={resize}>
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground"
            aria-label={resize}
            onClick={sideView.toggleExpanded}
          >
            {sideView.expanded ? <Minimize2 /> : <Maximize2 />}
          </Button>
        </IconTooltip>
      </span>
      <Button
        variant="ghost"
        size="icon"
        className="text-muted-foreground"
        aria-label={t`Close panel`}
        onClick={sideView.close}
      >
        <X />
      </Button>
    </div>
  );
}

function Title({ children }: { children: React.ReactNode }) {
  return (
    <SectionHeading as="h2" className="min-w-0 flex-1 truncate">
      {children}
    </SectionHeading>
  );
}

export function SideViewContent({ view }: { view: SideView }) {
  const sideView = useSideView();
  if (view.kind === "table") {
    return (
      <TablesPage
        key={view.tableId}
        beside={{
          tableId: view.tableId,
          controls: <Controls />,
          onClose: () => sideView?.close(),
        }}
      />
    );
  }
  if (view.kind === "file") {
    return (
      <section
        aria-label={view.name}
        className="flex h-full min-h-0 flex-col"
        onKeyDown={(event) =>
          selectFilePreviewContents(
            event,
            event.currentTarget.querySelector("[data-file-preview-body]"),
          )
        }
      >
        <FilePreview
          key={view.artifactId}
          {...view}
          title={<Title>{view.name}</Title>}
          controls={<Controls />}
          onClose={() => sideView?.close()}
        />
      </section>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border pl-3 pr-[calc(0.75rem+var(--window-controls))]">
        <Title>{view.block.title || <Trans>Table</Trans>}</Title>
        <Controls />
      </div>
      <TableBlockView block={view.block} fill />
    </div>
  );
}
