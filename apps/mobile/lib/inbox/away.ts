import type { AwayBrief } from "@lares/contracts";
import { bestEffort } from "@lares/logging/best-effort";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { rpc } from "../api/api";
import { settledSessionToken } from "../api/session";

/**
 * The "While you were away" brief. Opening or leaving the app is the person being there, so that
 * is when the server hears of it; nothing is polled.
 */
export function useAwayBrief() {
  const [brief, setBrief] = useState<AwayBrief | null>(null);

  useEffect(() => {
    let mounted = true;
    const touch = async () => {
      if (!(await settledSessionToken())) return;
      const { brief: next } = await rpc("away/touch", {});
      if (!mounted || !next || AppState.currentState !== "active") return;
      setBrief(next);
      // On screen in the foreground is seen, so no other device repeats it.
      await rpc("away/seen", { since: next.since });
    };
    const heard = () => void bestEffort("record that the person is here", touch());
    heard();
    const subscription = AppState.addEventListener("change", heard);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  return { brief, close: () => setBrief(null) };
}

/** The chat an away-brief line is about; `path` is the web app's address for it. */
export function awayTarget(entry: {
  path: string;
  botId: string;
  botName: string;
  spaceId: string;
}) {
  const groupId = /^\/app\/g\/([^/?]+)/.exec(entry.path)?.[1];
  return groupId
    ? { pathname: "/group-thread" as const, params: { groupId, spaceId: entry.spaceId } }
    : {
        pathname: "/thread" as const,
        params: { botId: entry.botId, spaceId: entry.spaceId, name: entry.botName },
      };
}
