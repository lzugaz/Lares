import type {
  AgentSkill,
  AgentSkillCatalogEntry,
  MemoryDocument,
  MemoryScope,
} from "@lares/contracts";
import { isDeletableMemoryDocument, omittedMemoryKilobytes } from "@lares/contracts/bot-memory";
import { activeOrganizationForSpace, canShareWithOrganization } from "@lares/core";
import { fetchFresh } from "@lares/core/query";
import {
  Badge,
  Button,
  Checkbox,
  Disclosure,
  Field,
  FieldLabel,
  FormActions,
  SectionHeading,
  Skeleton,
  Textarea,
} from "@lares/ui-web";
import { Tooltip, TooltipContent, TooltipTrigger } from "@lares/ui-web/components/ui/tooltip";
import { Trans, useLingui } from "@lingui/react/macro";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Download, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";
import {
  AvailabilityControl,
  AvailabilityLabel,
  reachesOtherSpaces,
  useOwnSpaces,
} from "../../components/integrations/space-availability";
import { useSpaceQueries } from "../../lib/query/query";
import { useSpaceRpc } from "../../lib/query/space-rpc";
import { useOrganizations } from "../../lib/spaces/organizations";
import { memoryDocumentLabel, useMemoryDocumentActions } from "../settings/SharedNotesSettings";

const NO_DOCS: MemoryDocument[] = [];
const NO_SKILLS: AgentSkillCatalogEntry[] = [];

const fieldClass =
  "mt-2 w-full bg-background font-mono text-body-sm leading-relaxed md:text-body-sm";

function rowClass(open: boolean): string {
  return `h-auto w-full justify-start whitespace-normal px-2.5 py-2.5 text-start ${open ? "bg-muted" : ""}`;
}

/**
 * The memory documents that shape how a bot behaves: its own, the ones every bot in the Space
 * reads, and a way to what bots know about the signed-in person.
 */
export function KnowledgeSection({
  botId,
  privateChats = false,
  canEditBotMemory = true,
  onOpenAboutYou,
}: {
  botId: string;
  privateChats?: boolean;
  canEditBotMemory?: boolean;
  onOpenAboutYou?: () => void;
}) {
  return (
    <>
      {privateChats ? (
        <MemoryDocumentList
          key={`${botId}-member`}
          input={{ botId, scope: "member" }}
          testId="bot-member-memory"
          label={<Trans>Your private memory</Trans>}
        />
      ) : null}
      <MemoryDocumentList
        key={botId}
        input={{ botId, scope: "bot" }}
        testId="bot-knowledge-memory"
        label={privateChats ? <Trans>Bot memory</Trans> : <Trans>Memory</Trans>}
        readOnly={!canEditBotMemory}
      />
      <MemoryDocumentList
        key={`${botId}-shared`}
        input={{ scope: "user" }}
        testId="bot-shared-memory"
        label={<Trans>Shared memory</Trans>}
      />
      {onOpenAboutYou ? (
        <Button
          variant="ghost"
          type="button"
          onClick={onOpenAboutYou}
          className="mt-6 h-auto min-h-11 w-full justify-between rounded-xl bg-muted/50 px-4 text-body font-normal text-foreground"
        >
          <Trans>About you</Trans>
          <ChevronRight
            aria-hidden="true"
            className="size-4 text-muted-foreground rtl:rotate-180"
          />
        </Button>
      ) : null}
    </>
  );
}

function MemoryDocumentList({
  input,
  testId,
  label,
  readOnly = false,
}: {
  input: { botId?: string; scope: MemoryScope };
  testId: string;
  label: ReactNode;
  readOnly?: boolean;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const list = queries.memory.list.queryOptions({ input });
  // Bots write memory as they run, so every open refreshes behind the cached list.
  const listQuery = useQuery({ ...list, refetchOnMount: "always" });
  const docs = listQuery.data ?? NO_DOCS;
  const budgetInput = input.scope === "bot" && input.botId ? { botId: input.botId } : null;
  const budgetOptions = budgetInput
    ? queries.memory.budget.queryOptions({ input: budgetInput })
    : null;
  const budgetQuery = useQuery(
    budgetOptions ?? { queryKey: ["memory-budget", "none"], queryFn: skipToken },
  );
  const budget = budgetInput && budgetQuery.data ? budgetQuery.data : null;
  const kb = budget ? omittedMemoryKilobytes(budget) : 0;
  const [showAll, setShowAll] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [loadedRevision, setLoadedRevision] = useState<number | undefined>();
  const [conflicted, setConflicted] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const { change, busy, actionError } = useMemoryDocumentActions({
    list,
    extraStaleKeys: budgetOptions ? [budgetOptions.queryKey] : [],
    getDraft: () => draft,
    getExpectedRevision: () => loadedRevision,
    onSaved: (_saved, { kind }) => {
      if (kind !== "download") closeDoc();
    },
    onConflict: () => setConflicted(true),
  });
  const error = actionError ?? (listQuery.isError ? t`Could not load` : null);

  function openDoc(doc: MemoryDocument) {
    setLoadedRevision(doc.revision);
    setConflicted(false);
    setOpenId(doc.id);
    setDraft(doc.content);
    change.reset();
    setConfirmingDelete(false);
  }

  function closeDoc() {
    setOpenId(null);
    setConflicted(false);
    setConfirmingDelete(false);
  }

  function remove(doc: MemoryDocument) {
    if (confirmingDelete) change.run({ kind: "remove", doc });
    else setConfirmingDelete(true);
  }

  if (docs.length === 0 && !error) return null;
  return (
    <section className="mt-6">
      <SectionHeading variant="label" className="mb-2">
        {label}
      </SectionHeading>
      <div data-testid={testId} className="overflow-hidden rounded-xl bg-muted/50">
        {error ? <div className="px-4 pt-3 pb-1 text-body-sm text-destructive">{error}</div> : null}
        {kb > 0 ? (
          <p
            className="px-4 pt-3 pb-1 text-body-sm text-muted-foreground"
            data-testid="memory-budget-note"
          >
            {t`About ${kb} KB of memory no longer reaches the bot.`}
          </p>
        ) : null}
        {conflicted ? (
          <div className="px-4 pt-3 pb-1 text-body-sm text-destructive">
            <Trans>Document changed. Reopen to edit the latest version.</Trans>
          </div>
        ) : null}
        <div>
          {(showAll ? docs : docs.slice(0, 5)).map((doc) => {
            const isOpen = openId === doc.id;
            const title = memoryDocumentLabel(
              doc.path,
              {
                main: t`Main memory`,
                archive: t`Archive`,
              },
              docs.map((entry) => entry.path),
            );
            return (
              <div key={doc.id} className="border-b border-border last:border-0">
                <div className="flex items-center gap-2 pe-2 transition-colors duration-150 hover:bg-accent/50">
                  <button
                    type="button"
                    disabled={busy}
                    aria-expanded={isOpen}
                    onClick={() => (isOpen ? closeDoc() : openDoc(doc))}
                    className="flex min-h-11 min-w-0 flex-1 items-center gap-2 py-2.5 ps-4 pe-2 text-start outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"
                  >
                    <ChevronRight
                      className={`size-4 shrink-0 text-muted-foreground transition-transform duration-150 rtl:rotate-180 ${isOpen ? "rotate-90 rtl:rotate-90" : ""}`}
                      aria-hidden
                    />
                    <span
                      className="min-w-0 truncate text-body font-normal text-foreground"
                      dir="auto"
                    >
                      {title}
                    </span>
                  </button>
                  <Tooltip>
                    <TooltipTrigger
                      render={<Button variant="ghost" size="icon" />}
                      aria-label={t`Download`}
                      disabled={busy}
                      onClick={() => change.run({ kind: "download", doc })}
                    >
                      <Download className="size-4" />
                    </TooltipTrigger>
                    <TooltipContent>
                      <Trans>Download</Trans>
                    </TooltipContent>
                  </Tooltip>
                </div>
                {isOpen ? (
                  <div className="px-4 pb-4 pt-1">
                    <Textarea
                      aria-label={title}
                      disabled={busy}
                      readOnly={readOnly}
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      rows={Math.min(16, Math.max(4, draft.split("\n").length + 1))}
                      className="w-full bg-background font-mono text-body-sm leading-relaxed md:text-body-sm"
                      dir="auto"
                    />
                    {readOnly ? null : (
                      <FormActions
                        className="mt-3"
                        destructive={
                          isDeletableMemoryDocument(doc.path) ? (
                            <Button
                              variant="ghost"
                              type="button"
                              disabled={busy}
                              onClick={() => remove(doc)}
                              size="sm"
                              className="text-destructive"
                            >
                              {confirmingDelete ? (
                                <Trans>Confirm delete</Trans>
                              ) : (
                                <Trans>Delete</Trans>
                              )}
                            </Button>
                          ) : null
                        }
                      >
                        <Button
                          variant="ghost"
                          type="button"
                          disabled={busy}
                          onClick={closeDoc}
                          size="sm"
                        >
                          <Trans>Cancel</Trans>
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          type="button"
                          disabled={busy || conflicted || draft === doc.content}
                          onClick={() => change.run({ kind: "save", doc })}
                        >
                          <Trans>Save</Trans>
                        </Button>
                      </FormActions>
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
        {docs.length > 5 && !showAll ? (
          <div className="px-2 py-1">
            <Button
              variant="ghost"
              size="sm"
              className="w-full text-muted-foreground"
              onClick={() => setShowAll(true)}
            >
              <Trans>Show more</Trans>
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function SkillSourceBadge({ source }: { source: AgentSkillCatalogEntry["source"] }) {
  if (source !== "builtin" && source !== "plugin") return null;
  return (
    <Badge
      variant="secondary"
      className="rounded-full px-1.5 py-0 text-caption font-normal text-muted-foreground"
    >
      {source === "builtin" ? <Trans>Built-in</Trans> : <Trans>Plugin</Trans>}
    </Badge>
  );
}

const NEW_SKILL_TEMPLATE = `---
name: my-skill
description: What this skill does and when the agent should use it.
---

Steps the agent should follow.
`;

const SKILL_SOURCE_ORDER = { user: 0, plugin: 1, builtin: 2 } as const;

/** What a bot can use: the person's skills and plugins' here, and what this bot was taught. */
export function BotSkillsSection({ botId }: { botId: string }) {
  return (
    <section className="mt-6">
      <SectionHeading variant="label" className="mb-2">
        <Trans>Skills</Trans>
      </SectionHeading>
      <div className="rounded-xl bg-muted/50 px-4 py-2">
        <TaughtSkills botId={botId} />
        <AgentSkills inBotSettings />
      </div>
    </section>
  );
}

function TaughtSkills({ botId }: { botId: string }) {
  const queries = useSpaceQueries();
  const taught = useQuery({
    ...queries.skills.list.queryOptions({ input: { botId } }),
    refetchOnMount: "always",
  }).data?.filter((skill) => skill.status === "saved");
  return taught?.map((skill) => (
    <div key={skill.id} className="py-2.5 text-body">
      <Disclosure
        summary={
          <span className="flex w-full items-center justify-between gap-3">
            <span className="min-w-0 truncate" dir="auto">
              {skill.name || skill.goal}
            </span>
            <span className="shrink-0 text-body-sm text-muted-foreground">
              <Trans>Taught</Trans>
            </span>
          </span>
        }
      >
        <p className="text-body-sm text-muted-foreground" dir="auto">
          {skill.playbook.whenToUse || skill.goal}
        </p>
        <ol className="mt-2 list-decimal ps-5 text-body-sm" dir="auto">
          {skill.playbook.steps.map((step, index) => (
            <li key={index}>{step}</li>
          ))}
        </ol>
      </Disclosure>
    </div>
  ));
}

/**
 * The Skills library lists the person's own and built-in skills, with plugin skills under their
 * plugin. A bot's settings list every skill it can use, the person's own first.
 */
export function AgentSkills({
  onCreateWithChat,
  inBotSettings = false,
}: {
  onCreateWithChat?: () => void;
  inBotSettings?: boolean;
} = {}) {
  const organizationList = useOrganizations();
  const canShare = canShareWithOrganization(activeOrganizationForSpace(organizationList));
  const organizationScopeId = useId();
  const [forOrganization, setForOrganization] = useState(false);

  const rpc = useSpaceRpc();
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  // The same list the composer offers as skill mentions, so a change here shows there at once.
  const list = queries.agentSkills.list.queryOptions();
  const listQuery = useQuery({ ...list, refetchOnMount: "always" });
  const listed = listQuery.data ?? NO_SKILLS;
  const skills = inBotSettings
    ? listed.toSorted((a, b) => SKILL_SOURCE_ORDER[a.source] - SKILL_SOURCE_ORDER[b.source])
    : listed.filter((skill) => skill.source !== "plugin");
  const [showAll, setShowAll] = useState(false);
  const shown = inBotSettings && !showAll ? skills.slice(0, 5) : skills;
  const loading = listQuery.isPending;
  const [open, setOpen] = useState<AgentSkill | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setError] = useState<string | null>(null);
  const error = actionError ?? (listQuery.isError ? t`Could not load` : null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const selection = useRef(0);
  const spaceCount = useOwnSpaces().length;

  async function refresh() {
    return fetchFresh(queryClient, list);
  }

  useEffect(
    () => () => {
      selection.current += 1;
    },
    [],
  );

  async function openSkill(entry: AgentSkillCatalogEntry) {
    if (busy) return;
    const current = ++selection.current;
    setCreating(false);
    setConfirmingDelete(false);
    setError(null);
    try {
      const skill = await rpc.agentSkills.get({ skillId: entry.id });
      // A slower response must not clobber a newer selection or a fresh draft.
      if (current !== selection.current) return;
      setOpen(skill);
      setDraft(skill.content);
    } catch {
      if (current !== selection.current) return;
      setError(t`Could not load skill`);
    }
  }

  async function save() {
    if (busy || !draft.trim()) return;
    setBusy(true);
    setError(null);
    try {
      if (creating) {
        await rpc.agentSkills.create({
          content: draft,
          ...(forOrganization ? { organization: true } : {}),
        });
      } else if (open) {
        await rpc.agentSkills.update({ skillId: open.id, content: draft });
      }
      setOpen(null);
      setCreating(false);
      setConfirmingDelete(false);
      try {
        await refresh();
      } catch {
        setError(t`Could not load`);
      }
    } catch {
      setError(t`Could not save skill`);
    } finally {
      setBusy(false);
    }
  }

  async function remove(skill: AgentSkill) {
    if (busy) return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    const skillId = skill.id;
    setBusy(true);
    setError(null);
    try {
      await rpc.agentSkills.remove({ skillId });
      if (open?.id === skillId) {
        setOpen(null);
        setConfirmingDelete(false);
      }
      try {
        await refresh();
      } catch {
        setError(t`Could not load`);
      }
    } catch {
      setError(t`Could not delete skill`);
    } finally {
      setBusy(false);
    }
  }

  const editorOpen = creating || open;
  return (
    <div data-testid="bot-knowledge-skills">
      {error ? <div className="px-2.5 pb-2 text-body-sm text-destructive">{error}</div> : null}
      {loading ? <Skeleton className="h-10 w-full" /> : null}
      {!loading && skills.length === 0 && !editorOpen && !error ? (
        <div className="px-2.5 py-1 text-body text-muted-foreground">
          <Trans>No skills yet</Trans>
        </div>
      ) : null}
      {!editorOpen
        ? shown.map((entry) => (
            <Button
              variant="ghost"
              key={entry.id}
              type="button"
              disabled={busy}
              onClick={() => void openSkill(entry)}
              className={`${rowClass(false)} -mx-2.5 w-[calc(100%+1.25rem)] block`}
            >
              <span className="flex w-full items-center justify-between gap-3">
                <span className="min-w-0 truncate text-body font-normal text-foreground" dir="auto">
                  {entry.name}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <AvailabilityLabel availability={entry.availability} />
                  {entry.organization ? (
                    <Trans>Organization</Trans>
                  ) : (
                    <SkillSourceBadge source={entry.source} />
                  )}
                </span>
              </span>
              <span className="mt-0.5 block truncate text-body-sm text-muted-foreground" dir="auto">
                {entry.description}
              </span>
            </Button>
          ))
        : null}
      {creating && (canShare || forOrganization) ? (
        <Field orientation="horizontal" className="mb-3">
          <Checkbox
            id={organizationScopeId}
            checked={forOrganization}
            onCheckedChange={setForOrganization}
            disabled={busy}
          />
          <FieldLabel htmlFor={organizationScopeId}>
            <Trans>Share with organization</Trans>
          </FieldLabel>
        </Field>
      ) : null}
      {editorOpen ? (
        <div className="pb-2">
          {open ? (
            <div className="flex min-h-7 items-center gap-2">
              <div className="min-w-0 truncate text-body font-normal text-foreground" dir="auto">
                {open.name}
              </div>
              {open.organization ? (
                <Trans>Organization</Trans>
              ) : (
                <SkillSourceBadge source={open.source} />
              )}
              {open.source === "user" && !open.organization ? (
                <div className="ms-auto">
                  <AvailabilityControl
                    kind="skill"
                    id={open.id}
                    availability={open.availability}
                    onChanged={async () => {
                      // Another skill may have been opened while this was saving; leave it alone.
                      const opened = selection.current;
                      // Narrowed away from this space, the skill can no longer be read here.
                      const here = (await refresh()).some((entry) => entry.id === open.id);
                      if (selection.current !== opened) return;
                      if (!here) {
                        selection.current += 1;
                        setOpen(null);
                        return;
                      }
                      const fresh = await rpc.agentSkills.get({ skillId: open.id });
                      if (selection.current === opened) setOpen(fresh);
                    }}
                  />
                </div>
              ) : null}
            </div>
          ) : null}
          <Textarea
            aria-label="SKILL.md"
            disabled={busy}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={Math.min(20, Math.max(8, draft.split("\n").length + 1))}
            readOnly={Boolean(open?.readOnly)}
            className={fieldClass}
            dir="auto"
          />
          <FormActions
            className="mt-3"
            destructive={
              open && !open.readOnly ? (
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  disabled={busy}
                  onClick={() => void remove(open)}
                  className={
                    confirmingDelete ? "bg-destructive/10 text-destructive" : "text-destructive"
                  }
                >
                  {confirmingDelete ? (
                    reachesOtherSpaces(open.availability, spaceCount) ? (
                      <Trans>Remove from every space?</Trans>
                    ) : (
                      <Trans>Confirm delete</Trans>
                    )
                  ) : (
                    <Trans>Delete</Trans>
                  )}
                </Button>
              ) : null
            }
          >
            <Button
              variant="ghost"
              size="sm"
              type="button"
              disabled={busy}
              onClick={() => {
                selection.current += 1;
                setOpen(null);
                setCreating(false);
                setConfirmingDelete(false);
              }}
              className="text-muted-foreground"
            >
              {open?.readOnly ? <Trans>Close</Trans> : <Trans>Cancel</Trans>}
            </Button>
            {!open?.readOnly ? (
              <Button
                variant="secondary"
                size="sm"
                type="button"
                disabled={busy || !draft.trim() || (!creating && draft === open?.content)}
                onClick={() => void save()}
              >
                <Trans>Save</Trans>
              </Button>
            ) : null}
          </FormActions>
        </div>
      ) : inBotSettings ? (
        skills.length > shown.length ? (
          <Button
            variant="ghost"
            size="sm"
            className="w-full text-muted-foreground"
            onClick={() => setShowAll(true)}
          >
            <Trans>Show more</Trans>
          </Button>
        ) : null
      ) : (
        <Button
          variant="ghost"
          type="button"
          disabled={busy}
          onClick={() => {
            if (onCreateWithChat) {
              onCreateWithChat();
              return;
            }
            selection.current += 1;
            setOpen(null);
            setForOrganization(false);
            setCreating(true);
            setConfirmingDelete(false);
            setDraft(NEW_SKILL_TEMPLATE);
            setError(null);
          }}
          className="-mx-2.5 mt-2 h-auto min-h-11 w-[calc(100%+1.25rem)] justify-between px-2.5 py-2.5 text-body font-normal text-foreground"
        >
          <Trans>New skill</Trans>
          <Plus aria-hidden="true" className="size-4 text-muted-foreground" />
        </Button>
      )}
    </div>
  );
}
