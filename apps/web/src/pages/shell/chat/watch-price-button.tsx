import { ROUTINE_NAME_MAX_LENGTH } from "@lares/contracts";
import { Button, Input, Popover, PopoverContent, PopoverTrigger } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Eye } from "lucide-react";
import { useState } from "react";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { parseTargetPrice } from "../../../lib/routines/price-watch";

/** Starts a price watch on a product card's page; turning it off is in the bot's routines. */
export function WatchPriceButton({
  botId,
  url: link,
  title,
}: {
  botId: string;
  url: string;
  title: string;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  // A "#" part only picks a place on the page, and a watch takes the page's own address.
  const url = link.replace(/#.*$/, "");
  const routines = useQuery(queries.routines.list.queryOptions({ input: { botId } })).data;
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const save = useSave({
    failed: t`Could not start the price watch`,
    stale: [queries.routines.list.queryKey({ input: { botId } })],
    save: async (amount: number | undefined, rpc) => {
      const product = title.slice(0, ROUTINE_NAME_MAX_LENGTH - 12);
      await rpc.routines.create({
        botId,
        name: t`Price: ${product}`,
        // Fixed words: nothing a shop wrote becomes an instruction to the bot.
        prompt: t`Tell me the new price and link the product page.`,
        crons: [],
        active: true,
        watch: { kind: "price", url, ...(amount ? { target: amount } : {}) },
      });
    },
    onSaved: () => setOpen(false),
  });
  const watched = routines?.some(
    (routine) => routine.active && routine.watch?.kind === "price" && routine.watch.url === url,
  );
  if (watched)
    return (
      <p className="flex items-center gap-2 px-4 pb-3 text-body-sm text-muted-foreground">
        <Eye size={16} aria-hidden="true" />
        <Trans>Watching price</Trans>
      </p>
    );
  const amount = target.trim() ? parseTargetPrice(target) : undefined;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="ghost" size="sm" className="mx-2 mb-2" />}>
        <Eye aria-hidden="true" />
        <Trans>Watch price</Trans>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56">
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (amount !== null) save.run(amount);
          }}
        >
          <Input
            aria-label={t`Target price (optional)`}
            placeholder={t`Target price (optional)`}
            inputMode="decimal"
            value={target}
            disabled={save.pending}
            onChange={(event) => setTarget(event.target.value)}
          />
          <Button type="submit" size="sm" disabled={save.pending || amount === null}>
            <Trans>Watch</Trans>
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
