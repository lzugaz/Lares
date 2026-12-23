import type { Bot, Group } from "@lares/contracts";
import {
  BotAvatar,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@lares/ui-web";
import { useLingui } from "@lingui/react/macro";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

/**
 * Whose model the message box shows. A one-to-one chat has one bot; a group's bots each have
 * their own model, so the person picks a member first.
 */
export function useModelBot(active: Bot | undefined, group: Group | undefined, bots: Bot[]) {
  const [picked, setPicked] = useState<Record<string, string>>({});
  if (!group) return { bot: active, members: [] as Bot[], choose: () => {} };
  const members = group.members.flatMap(
    (member) => bots.find((bot) => bot.id === member.botId) ?? [],
  );
  return {
    bot: members.find((bot) => bot.id === picked[group.id]) ?? members[0],
    members,
    choose: (botId: string) => setPicked((current) => ({ ...current, [group.id]: botId })),
  };
}

export type ModelBot = ReturnType<typeof useModelBot>;

/** The group member whose model the button beside it changes. */
export function GroupModelMember({ bot, members, choose }: ModelBot & { bot: Bot }) {
  const { t } = useLingui();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${t`Bot`}: ${bot.name}`}
        className="flex h-8 min-w-0 max-w-40 items-center gap-1.5 rounded-full px-2.5 text-body-sm text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <BotAvatar avatarSet={bot.avatarSet} color={bot.color} identity={bot.id} size={18} />
        <span className="min-w-0 truncate">{bot.name}</span>
        <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" className="w-52">
        <DropdownMenuRadioGroup value={bot.id} onValueChange={choose}>
          {members.map((member) => (
            <DropdownMenuRadioItem key={member.id} value={member.id}>
              <BotAvatar
                avatarSet={member.avatarSet}
                color={member.color}
                identity={member.id}
                size={18}
              />
              <span className="min-w-0 truncate">{member.name}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
