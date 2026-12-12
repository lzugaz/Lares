import type { AboutMe } from "@lares/contracts";
import { useQuery } from "@tanstack/react-query";
import { accountRpcQuery, queryClient, useSave } from "../query/query";

/** One remembered thing, as the entry screen is opened with it. */
export type AboutYouEntry = {
  /** The saved city is changed as a preference; a fact is a line of a memory document. */
  kind: "location" | "fact";
  text: string;
  /** A bot's private memory document; absent for the shared profile. */
  documentId?: string;
  revision?: number;
  line?: number;
};

type AboutYouRow = { key: string; entry: AboutYouEntry; archived?: boolean };
type AboutYouSection = {
  key: string;
  /** The bot's name, or null for what all of the person's bots share. */
  bot: { name: string; space: string | null } | null;
  rows: AboutYouRow[];
};

/** What to list: the shared profile first, then each bot's private memory of the person. */
export function aboutYouSections(about: AboutMe): AboutYouSection[] {
  const spaceCount = new Set(about.bots.map((bot) => bot.spaceId)).size;
  const shared: AboutYouRow[] = [
    ...(about.location
      ? [{ key: "location", entry: { kind: "location" as const, text: about.location } }]
      : []),
    ...about.profile.entries.map((entry) => ({
      key: `${about.profile.revision}-${entry.line}`,
      entry: {
        kind: "fact" as const,
        text: entry.text,
        revision: about.profile.revision,
        line: entry.line,
      },
    })),
  ];
  return [
    { key: "shared", bot: null, rows: shared },
    ...about.bots.map((bot) => ({
      key: bot.botId,
      bot: { name: bot.botName, space: spaceCount > 1 ? bot.spaceName : null },
      rows: bot.documents.flatMap((doc) =>
        doc.entries.map((entry) => ({
          key: `${doc.id}-${doc.revision}-${entry.line}`,
          archived: doc.archived,
          entry: {
            kind: "fact" as const,
            text: entry.text,
            documentId: doc.id,
            revision: doc.revision,
            line: entry.line,
          },
        })),
      ),
    })),
  ].filter((section) => section.rows.length > 0);
}

const aboutRead = () => accountRpcQuery("aboutMe/read");
const stale = () => [aboutRead().queryKey, accountRpcQuery("me").queryKey] as const;

/** What the signed-in person's bots remember about them, and forgetting all of it. */
export function useAboutYou() {
  const { data: about, error, refetch } = useQuery(aboutRead(), queryClient);
  const forget = useSave({
    save: async (_: undefined, send) => {
      await send("aboutMe/forgetAll", undefined);
    },
    stale: stale(),
  });
  return { about, error, refetch, forget };
}

/**
 * Saves or deletes one entry. An edit carries the revision the entry was read at, so one made
 * after another change is refused: the list is read again and `onConflict` says so.
 */
export function useAboutYouEntrySave({
  entry,
  onSaved,
  onConflict,
}: {
  entry: AboutYouEntry;
  onSaved: () => void;
  onConflict: () => void;
}) {
  return useSave({
    save: async (content: string | null, send) => {
      if (entry.kind === "location") {
        await send("preferences/update", { location: content ?? "" });
        return;
      }
      await send("aboutMe/edit", {
        documentId: entry.documentId,
        revision: entry.revision ?? 0,
        line: entry.line ?? 0,
        content,
      });
    },
    stale: stale(),
    onSaved,
    onFailed: (error) => {
      if ((error as { code?: unknown }).code !== "CONFLICT") return;
      void queryClient.invalidateQueries({ queryKey: aboutRead().queryKey });
      onConflict();
    },
    closesScreen: true,
  });
}
