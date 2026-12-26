import type { ScratchpadItem } from "@lares/contracts";
import { isGoal, orderedGoals } from "@lares/core";
import { writeSaved } from "@lares/core/query";
import {
  Button,
  Checkbox,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Progress,
  SectionHeading,
} from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useSave, useSpaceQueries } from "../../lib/query/query";

type Change =
  | { item: ScratchpadItem; steps: NonNullable<ScratchpadItem["steps"]> }
  | { item: ScratchpadItem; status: "open" | "done" };

/** The bot's goals: what each is, how far along it is, and its steps behind a tap. */
export function GoalsSection({ botId }: { botId: string }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const list = queries.scratchpad.list.queryOptions({ input: { botId } });
  const { data } = useQuery({ ...list, refetchOnMount: "always" });
  const change = useSave({
    stale: [list.queryKey],
    save: async (input: Change, rpc) => {
      const updated = await rpc.scratchpad.update({
        itemId: input.item.id,
        ...("steps" in input ? { steps: input.steps } : { status: input.status }),
      });
      await writeSaved(queryClient, list.queryKey, (current) =>
        (current ?? [])
          .map((item) => (item.id === updated.id ? updated : item))
          .filter((item) => item.status !== "done"),
      );
    },
  });
  const goals = orderedGoals((data ?? []).filter(isGoal));
  if (!goals.length) return null;

  return (
    <section data-testid="bot-goals">
      <SectionHeading variant="label" className="mb-2 flex min-h-6 items-center">
        <Trans>Goals</Trans>
      </SectionHeading>
      <div className="rounded-xl bg-muted/50 px-4 py-1">
        {goals.map((goal) => {
          const steps = goal.steps ?? [];
          const done = steps.filter((step) => step.done).length;
          const total = steps.length;
          const paused = goal.status === "parked";
          return (
            <Collapsible key={goal.id} className="py-3">
              <CollapsibleTrigger className="flex w-full items-start gap-2 rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="min-w-0 flex-1">
                  <span
                    dir="auto"
                    className={`block break-words text-body-lg ${paused ? "text-muted-foreground" : "text-foreground"}`}
                  >
                    {goal.title}
                  </span>
                  <span className="mt-0.5 block text-body-sm text-muted-foreground">
                    {paused ? (
                      <Trans>Paused</Trans>
                    ) : (
                      <Trans>
                        {done} of {total} steps
                      </Trans>
                    )}
                  </span>
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className="mt-1 size-3.5 shrink-0 text-muted-foreground transition-transform [[data-panel-open]_&]:rotate-180"
                />
              </CollapsibleTrigger>
              <Progress
                aria-label={t`Progress on ${goal.title}`}
                value={Math.round((done / total) * 100)}
                className="mt-2"
              />
              <CollapsibleContent>
                <ul className="pt-3">
                  {steps.map((step, index) => (
                    <li key={`${index}:${step.title}`}>
                      <label
                        htmlFor={`${goal.id}-step-${index}`}
                        className="flex min-h-9 cursor-pointer items-start gap-2 py-1.5 text-body"
                      >
                        <Checkbox
                          id={`${goal.id}-step-${index}`}
                          checked={step.done}
                          disabled={change.pending}
                          onCheckedChange={(checked) =>
                            change.run({
                              item: goal,
                              steps: steps.map((entry, at) =>
                                at === index ? { ...entry, done: checked === true } : entry,
                              ),
                            })
                          }
                          className="mt-0.5"
                        />
                        <span
                          dir="auto"
                          className={`min-w-0 break-words ${step.done ? "text-muted-foreground line-through" : "text-foreground"}`}
                        >
                          {step.title}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-1 -ms-2 text-muted-foreground"
                  disabled={change.pending}
                  onClick={() => change.run({ item: goal, status: paused ? "open" : "done" })}
                >
                  {paused ? <Trans>Resume</Trans> : <Trans>Finish goal</Trans>}
                </Button>
              </CollapsibleContent>
            </Collapsible>
          );
        })}
      </div>
      {change.error ? (
        <div className="mt-2 text-body-sm text-destructive">{t`Could not update`}</div>
      ) : null}
    </section>
  );
}
