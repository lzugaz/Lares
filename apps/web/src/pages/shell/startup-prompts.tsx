import type { Me } from "@lares/contracts";
import type { Dispatch, SetStateAction } from "react";
import { HostComputerPrompt } from "./host-computer-prompt";
import { TimezonePrompt, withSavedTimezone } from "./timezone-prompt";

/** What the app may need to ask when it opens: the computer to use, and the timezone. */
export function StartupPrompts({
  userId,
  me,
  setMe,
}: {
  userId: string | undefined;
  /** Null when the account could not be read, undefined while it loads. */
  me: Me | null | undefined;
  setMe: Dispatch<SetStateAction<Me | null | undefined>>;
}) {
  return (
    <>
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
