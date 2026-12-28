import type { Me } from "@lares/contracts";
import type { Dispatch, SetStateAction } from "react";
import { AwayBrief } from "./away-brief";
import { HostComputerPrompt } from "./host-computer-prompt";
import { TimezonePrompt, withSavedTimezone } from "./timezone-prompt";

/** What the app may have for the person when it opens: questions, and what they missed. */
export function StartupPrompts({
  userId,
  me,
  setMe,
  openSpaceChat,
}: {
  userId: string | undefined;
  /** Null when the account could not be read, undefined while it loads. */
  me: Me | null | undefined;
  setMe: Dispatch<SetStateAction<Me | null | undefined>>;
  openSpaceChat: (spaceId: string, path: string) => void;
}) {
  return (
    <>
      {userId ? <AwayBrief key={`away:${userId}`} openSpaceChat={openSpaceChat} /> : null}
      {me !== undefined ? (
        <HostComputerPrompt initialMe={me ?? undefined} onMeUpdated={setMe} />
      ) : null}
      {userId && me ? (
        <TimezonePrompt
          key={userId}
          userId={userId}
          timezone={me.timezone}
          onSaved={(saved, adopted) => setMe((prev) => withSavedTimezone(prev, saved, adopted))}
        />
      ) : null}
    </>
  );
}
