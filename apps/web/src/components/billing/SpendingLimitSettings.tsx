import type {
  PurchaseLimit,
  SpendingCurrency,
  SpendingLimit,
  SpendingPayment,
  SpendingPeriod,
  SpendingStatus,
} from "@lares/contracts";
import { SPENDING_CURRENCIES } from "@lares/contracts";
import { formatMinorAmount, parseLimitInput } from "@lares/core";
import { writeSaved } from "@lares/core/query";
import {
  Button,
  FormActions,
  Input,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { formatRelativeTime } from "../../lib/locale/relative-time";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { SettingsGroup, SettingsRow } from "../settings/SettingsRows";

/** The account's spending limit, once the user has a way to pay. */
export function SpendingLimitSettings() {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const id = useId();
  const query = useQuery(queries.spendingLimit.get.queryOptions());
  const status = query.data;
  const [editing, setEditing] = useState<Form | null>(null);
  const save = useSave({
    failed: t`Could not save spending limit`,
    save: async (next: Limits, rpc) => {
      const saved: SpendingStatus = await rpc.spendingLimit.set(next);
      await writeSaved(queryClient, queries.spendingLimit.get.queryKey(), () => saved);
    },
    onSaved: () => setEditing(null),
  });
  const saving = save.pending;
  const payments = useQuery({
    ...queries.spendingLimit.payments.queryOptions(),
    enabled: Boolean(status?.shown),
  }).data;
  if (!status?.shown) return null;
  const { limit, perPurchase, spent } = status;
  const set = Boolean(limit || perPurchase);
  const money = (amount: number, currency: string) =>
    formatMinorAmount(amount, currency, i18n.locale);
  const periods: Array<{ value: SpendingPeriod; label: string }> = [
    { value: "day", label: t`Daily` },
    { value: "week", label: t`Weekly` },
    { value: "month", label: t`Monthly` },
    { value: "none", label: t`No reset` },
  ];

  function summary({ amount, currency, period }: SpendingLimit) {
    const shown = money(amount, currency);
    if (period === "day") return t`${shown} a day`;
    if (period === "week") return t`${shown} a week`;
    if (period === "month") return t`${shown} a month`;
    return t`${shown} in total`;
  }

  function spentText({ currency, period }: SpendingLimit) {
    const shown = money(spent, currency);
    if (period === "day") return t`${shown} spent today`;
    if (period === "week") return t`${shown} spent this week`;
    if (period === "month") return t`${shown} spent this month`;
    return t`${shown} spent`;
  }

  function each({ amount, currency }: PurchaseLimit) {
    const shown = money(amount, currency);
    return t`${shown} per purchase`;
  }

  function edit() {
    setEditing({
      perPurchase: perPurchase ? String(perPurchase.amount / 100) : "",
      total: limit ? String(limit.amount / 100) : "",
      currency: limit?.currency ?? perPurchase?.currency ?? "usd",
      period: limit?.period ?? "month",
    });
    save.reset();
  }

  // Either field may be left empty; what is filled must be an amount, and one must be.
  function limits({ perPurchase, total, currency, period }: Form): Limits | null {
    const [one, all] = [perPurchase, total].map((text) =>
      text.trim() ? parseLimitInput(text) : undefined,
    );
    if (one === null || all === null || (one === undefined && all === undefined)) return null;
    return {
      limit: all ? { amount: all, currency, period } : null,
      perPurchase: one ? { amount: one, currency } : null,
    };
  }

  const next = editing ? limits(editing) : null;
  return (
    <SettingsGroup data-testid="spending-limit">
      <SettingsRow
        label={<Trans>Spending limit</Trans>}
        control={
          editing ? null : (
            <>
              <span className="text-body-sm text-muted-foreground">
                {set ? (
                  [perPurchase && each(perPurchase), limit && summary(limit)]
                    .filter(Boolean)
                    .join(", ")
                ) : (
                  <Trans>None</Trans>
                )}
              </span>
              <Button variant="secondary" size="sm" onClick={edit}>
                {set ? <Trans>Edit</Trans> : <Trans>Set</Trans>}
              </Button>
            </>
          )
        }
      >
        {limit && !editing ? (
          <p className="mt-1 text-body-sm text-muted-foreground">{spentText(limit)}</p>
        ) : null}
        {set || editing ? (
          <p className="mt-1 text-body-sm text-muted-foreground">
            <Trans>
              Checked against the total the page shows. A shop can charge something else.
            </Trans>
          </p>
        ) : null}
        {editing ? (
          <form
            className="mt-2 flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (next) save.run(next);
            }}
          >
            <div className="flex flex-wrap items-center gap-2">
              {(["perPurchase", "total"] as const).map((field, index) => (
                <label
                  key={field}
                  htmlFor={`${id}-${field}`}
                  className="flex items-center gap-2 text-body-sm text-muted-foreground"
                >
                  {field === "perPurchase" ? <Trans>Per purchase</Trans> : <Trans>Total</Trans>}
                  <Input
                    id={`${id}-${field}`}
                    data-testid={field === "total" ? "spending-total" : "spending-per-purchase"}
                    inputMode="decimal"
                    className="w-24"
                    value={editing[field]}
                    disabled={saving}
                    autoFocus={index === 0}
                    onChange={(event) => setEditing({ ...editing, [field]: event.target.value })}
                  />
                </label>
              ))}
              <Select
                value={editing.currency}
                onValueChange={(value) =>
                  setEditing({ ...editing, currency: value as SpendingCurrency })
                }
                items={SPENDING_CURRENCIES.map((currency) => ({
                  value: currency,
                  label: currency.toUpperCase(),
                }))}
              >
                <SelectTrigger aria-label={t`Currency`} className="w-24" disabled={saving}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false} align="start">
                  <SelectGroup>
                    {SPENDING_CURRENCIES.map((currency) => (
                      <SelectItem key={currency} value={currency}>
                        {currency.toUpperCase()}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Select
                value={editing.period}
                onValueChange={(value) =>
                  setEditing({ ...editing, period: value as SpendingPeriod })
                }
                items={periods}
              >
                <SelectTrigger aria-label={t`Resets`} className="w-32" disabled={saving}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false} align="start">
                  <SelectGroup>
                    {periods.map((period) => (
                      <SelectItem key={period.value} value={period.value}>
                        {period.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            <FormActions
              destructive={
                set ? (
                  <Button
                    type="button"
                    variant="destructive-secondary"
                    size="sm"
                    disabled={saving}
                    onClick={() => save.run({ limit: null, perPurchase: null })}
                  >
                    <Trash2 data-icon="inline-start" />
                    <Trans>Remove</Trans>
                  </Button>
                ) : null
              }
            >
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={saving}
                onClick={() => setEditing(null)}
              >
                <Trans>Cancel</Trans>
              </Button>
              <Button type="submit" size="sm" disabled={saving || !next}>
                <Trans>Save</Trans>
              </Button>
            </FormActions>
          </form>
        ) : null}
      </SettingsRow>
      {payments?.length ? <RecentPayments payments={payments} money={money} /> : null}
    </SettingsGroup>
  );
}

type Form = {
  perPurchase: string;
  total: string;
  currency: SpendingCurrency;
  period: SpendingPeriod;
};
type Limits = { limit: SpendingLimit | null; perPurchase: PurchaseLimit | null };

const FIRST_PAYMENTS = 5;

function RecentPayments({
  payments,
  money,
}: {
  payments: SpendingPayment[];
  money: (amount: number, currency: string) => string;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? payments : payments.slice(0, FIRST_PAYMENTS);
  return (
    <SettingsRow label={<Trans>Recent payments</Trans>}>
      <ul className="mt-1 divide-y divide-border" data-testid="spending-payments">
        {shown.map((payment) => (
          <li key={payment.id} className="flex items-baseline justify-between gap-4 py-2">
            <div className="min-w-0">
              <p className="truncate text-body-sm text-foreground">{payment.site}</p>
              <p className="truncate text-label text-muted-foreground">
                {[payment.botName, formatRelativeTime(payment.createdAt)]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <span className="shrink-0 text-body-sm tabular-nums text-foreground">
              {money(payment.amount, payment.currency)}
            </span>
          </li>
        ))}
      </ul>
      {!all && payments.length > FIRST_PAYMENTS ? (
        <Button variant="ghost" size="sm" className="-ml-2" onClick={() => setAll(true)}>
          <Trans>Show all</Trans>
        </Button>
      ) : null}
    </SettingsRow>
  );
}
