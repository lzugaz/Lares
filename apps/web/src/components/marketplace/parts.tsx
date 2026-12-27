import type { ConnectionCatalogItem } from "@lares/contracts";
import { Button, SectionHeading } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import type { LucideIcon } from "lucide-react";
import { Check, ChevronDown, ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import { useId, useState } from "react";
import { PluginLogo, ROW_HOVER } from "../integrations/plugin-marketplace";

function ItemIcon({ icon: Icon, large = false }: { icon: LucideIcon; large?: boolean }) {
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center border border-border/60 bg-muted text-foreground ${
        large ? "h-14 w-14 rounded-2xl" : "h-10 w-10 rounded-xl"
      }`}
    >
      <Icon size={large ? 24 : 18} />
    </span>
  );
}

/** A bot or team in the list; the whole card opens its page. */
export function ItemCard({
  icon,
  name,
  summary,
  mark,
  testId,
  onClick,
  children,
}: {
  icon: LucideIcon;
  name: string;
  summary: string;
  mark?: ReactNode;
  testId: string;
  onClick: () => void;
  children?: ReactNode;
}) {
  const titleId = useId();
  const summaryId = useId();
  return (
    <button
      type="button"
      data-testid={testId}
      aria-labelledby={titleId}
      aria-describedby={summaryId}
      onClick={onClick}
      className={`flex min-w-0 flex-col gap-3 rounded-2xl border border-border/70 p-4 text-start focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${ROW_HOVER}`}
    >
      <span className="flex w-full min-w-0 items-center gap-3">
        <ItemIcon icon={icon} />
        <span className="min-w-0 flex-1">
          <span id={titleId} className="block truncate text-body-lg font-medium text-foreground">
            {name}
          </span>
          <span id={summaryId} className="line-clamp-2 text-body-sm text-muted-foreground">
            {summary}
          </span>
        </span>
        {mark}
      </span>
      {children}
    </button>
  );
}

export function DetailHeader({
  icon,
  name,
  summary,
  busy,
  onBack,
  children,
}: {
  icon: LucideIcon;
  name: string;
  summary: string;
  busy: boolean;
  onBack: () => void;
  /** The page's actions. */
  children: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <div className="flex items-start gap-4">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="mt-3.5 -ms-2 text-muted-foreground"
        aria-label={t`Back`}
        disabled={busy}
        onClick={onBack}
      >
        <ChevronLeft />
      </Button>
      {/* A narrow window keeps the room for the name. */}
      <span className="hidden sm:block">
        <ItemIcon icon={icon} large />
      </span>
      <div className="min-w-0 flex-1 pt-1">
        <SectionHeading as="h2" variant="heading" className="truncate">
          {name}
        </SectionHeading>
        <p className="text-body text-muted-foreground">{summary}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1 pt-2">{children}</div>
    </div>
  );
}

export type AddedRow = {
  key: string;
  icon: LucideIcon;
  title: string;
  /** A short mark beside the title. */
  tag?: string;
  detail: string;
  body?: ReactNode;
};

/** What installing adds, each row opening to the whole text it puts in the account. */
export function AddsList({ rows }: { rows: AddedRow[] }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  return (
    <ul className="divide-y divide-border/60 rounded-xl border border-border/70">
      {rows.map((row) => {
        const Icon = row.icon;
        const isOpen = expanded === row.key;
        const label = (
          <>
            <Icon size={16} className="shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2">
                <span className="truncate text-body-lg font-medium">{row.title}</span>
                {row.tag ? (
                  <span className="shrink-0 text-body-sm text-muted-foreground">{row.tag}</span>
                ) : null}
              </span>
              <span className="block truncate text-body-sm text-muted-foreground">
                {row.detail}
              </span>
            </span>
          </>
        );
        return (
          <li key={row.key}>
            {row.body ? (
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setExpanded(isOpen ? null : row.key)}
                className="flex w-full items-center gap-3 px-4 py-3 text-start focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
              >
                {label}
                <ChevronDown
                  size={16}
                  className={`shrink-0 text-muted-foreground transition-transform ${
                    isOpen ? "rotate-180" : ""
                  }`}
                />
              </button>
            ) : (
              <div className="flex items-center gap-3 px-4 py-3">{label}</div>
            )}
            {isOpen && row.body ? (
              <div className="mx-4 mb-3 rounded-lg bg-background px-3.5 py-2.5 text-body-sm">
                {row.body}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function Section({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <SectionHeading className="px-1">{title}</SectionHeading>
      {children}
    </section>
  );
}

export function AppsSection({ apps }: { apps: ConnectionCatalogItem[] }) {
  const { t } = useLingui();
  return (
    <Section title={<Trans>Works with</Trans>}>
      <ul className="divide-y divide-border/60 rounded-xl border border-border/70">
        {apps.map((app) => (
          <li key={app.slug} className="flex items-center gap-3 px-4 py-3">
            <PluginLogo name={app.name} logo={app.logo} />
            <span className="min-w-0 flex-1 truncate text-body-lg font-medium">{app.name}</span>
            {app.connected ? (
              <Check role="img" aria-label={t`Connected`} className="size-4 text-success" />
            ) : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}
