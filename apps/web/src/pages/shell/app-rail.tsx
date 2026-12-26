import { Button } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import type { RefObject } from "react";
import { createContext, Suspense, use, useLayoutEffect, useMemo, useRef } from "react";
import { Outlet } from "react-router-dom";
import { IconTooltip } from "../../components/IconTooltip";
import { PageLoading } from "../../components/PageLoading";
import { WindowChrome } from "../../components/WindowChrome";
import { desktopBridge, windowChromeKind } from "../../lib/platform/desktop";
import { useQueryUserId } from "../../lib/query/query";
import type { Organization } from "../../lib/spaces/organizations";
import { switchOrganization, useOrganizations } from "../../lib/spaces/organizations";

type OpenSpaceChat = (spaceId: string, path: string) => void;

const AppRailContext = createContext<{
  shown: boolean;
  openSpaceChat: RefObject<OpenSpaceChat | undefined>;
} | null>(null);

/** True when the rail is on screen from the md breakpoint up and holds the window controls there. */
export function useAppRail() {
  return use(AppRailContext)?.shown ?? false;
}

/** Lets the rail switch organizations in place while this shell is open. */
export function useRailSpaceSwitch(openSpaceChat: OpenSpaceChat) {
  const rail = use(AppRailContext);
  useLayoutEffect(() => {
    if (!rail) return;
    rail.openSpaceChat.current = openSpaceChat;
    return () => {
      if (rail.openSpaceChat.current === openSpaceChat) rail.openSpaceChat.current = undefined;
    };
  }, [rail, openSpaceChat]);
}

/**
 * The rail beside the sidebar, shown only to someone in more than one organization. It stays in
 * place as pages change.
 */
export function AppRailLayout() {
  const { organizations, activeOrganizationId } = useOrganizations();
  const shown = organizations.length > 1;
  const openSpaceChat = useRef<OpenSpaceChat | undefined>(undefined);
  const context = useMemo(() => ({ shown, openSpaceChat }), [shown]);
  // The same tree either way, so the rail appearing never remounts the page beside it.
  return (
    <AppRailContext value={context}>
      <div className="flex h-full min-w-0">
        {shown ? (
          <AppRail
            organizations={organizations}
            activeOrganizationId={activeOrganizationId}
            openSpaceChat={openSpaceChat}
          />
        ) : null}
        <div className="h-full min-w-0 flex-1">
          {/* A page still loading leaves the rail on screen instead of blanking the window. */}
          <Suspense fallback={shown ? null : <PageLoading />}>
            <Outlet />
          </Suspense>
        </div>
      </div>
    </AppRailContext>
  );
}

/** Matches the mini sidebar's tiles so both rails align vertically and share one hover box. */
const RAIL_TILE = "app-no-drag size-12 rounded-xl";

/** As wide as the macOS window controls, which sit at its top on desktop. */
function AppRail({
  organizations,
  activeOrganizationId,
  openSpaceChat,
}: {
  organizations: Organization[];
  activeOrganizationId: string | null;
  openSpaceChat: RefObject<OpenSpaceChat | undefined>;
}) {
  const { t } = useLingui();
  const userId = useQueryUserId();
  const hasWindowChrome = windowChromeKind(desktopBridge()) !== "none";
  return (
    <nav
      data-testid="app-rail"
      aria-label={t`Organizations`}
      className={`app-drag hidden w-18 shrink-0 flex-col items-center gap-1 overflow-y-auto border-e border-sidebar-border bg-sidebar pb-3 md:flex ${hasWindowChrome ? "pt-5" : "pt-0.5"}`}
    >
      {hasWindowChrome ? <WindowChrome className="mb-2" /> : null}
      {organizations.map((organization) => (
        <OrganizationButton
          key={organization.id}
          organization={organization}
          current={organization.id === activeOrganizationId}
          onSwitch={() => void switchOrganization(userId, organization, openSpaceChat.current)}
        />
      ))}
    </nav>
  );
}

function OrganizationButton({
  organization,
  current,
  onSwitch,
}: {
  organization: Organization;
  current: boolean;
  onSwitch: () => void;
}) {
  const unread = !current && organization.hasUnread === true;
  return (
    <IconTooltip label={organization.name} side="inline-end">
      <Button
        variant="ghost"
        size="icon-lg"
        aria-current={current ? "true" : undefined}
        className={`${RAIL_TILE} relative ${current ? "bg-sidebar-accent" : ""}`}
        onClick={current ? undefined : onSwitch}
      >
        <span
          aria-hidden="true"
          className={`flex size-8 items-center justify-center rounded-lg text-body font-medium ${current ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
        >
          {Array.from(organization.name.trim())[0]?.toUpperCase() ?? ""}
        </span>
        <span className="sr-only">{organization.name}</span>
        {unread ? (
          <>
            <span
              aria-hidden="true"
              data-organization-unread-dot
              className="absolute end-1.5 top-1.5 size-2 rounded-full bg-unread ring-2 ring-sidebar"
            />
            <span className="sr-only">
              <Trans> (unread)</Trans>
            </span>
          </>
        ) : null}
      </Button>
    </IconTooltip>
  );
}
