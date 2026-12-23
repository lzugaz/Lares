import { describe, expect, it } from "vitest";
import { liveActionsRisk } from "./live-action.js";
import {
  LIVE_IDLE_MS,
  liveClientNonce,
  liveSessionActive,
  liveSessionIdFromClientNonce,
} from "./live-session.js";

describe("Live sessions", () => {
  const now = Date.parse("2027-01-01T12:00:00Z");
  const session = {
    endedAt: null,
    expiresAt: new Date(now + 1_000),
    lastActiveAt: new Date(now),
  };

  it("expires when ended, unrenewed or idle", () => {
    expect(liveSessionActive(session, now)).toBe(true);
    expect(liveSessionActive({ ...session, endedAt: new Date(now) }, now)).toBe(false);
    expect(liveSessionActive({ ...session, expiresAt: new Date(now) }, now)).toBe(false);
    expect(liveSessionActive({ ...session, lastActiveAt: new Date(now - LIVE_IDLE_MS) }, now)).toBe(
      false,
    );
  });

  it("ties a message to its session through the client nonce", () => {
    expect(liveSessionIdFromClientNonce(liveClientNonce("abc", "one"))).toBe("abc");
    for (const other of ["live:", "live::one", "call:abc:one", "abc", null, undefined])
      expect(liveSessionIdFromClientNonce(other)).toBeUndefined();
  });

  it("sorts actions before anything judges them", () => {
    const tree = "[1] AXTextField Search\n[2] AXSecureTextField Password";
    const risk = (...actions: Parameters<typeof liveActionsRisk>[0]) =>
      liveActionsRisk(actions, tree);
    expect(risk({ kind: "scroll" }, { kind: "key", key: "Tab" }, { kind: "wait" })).toBe(
      "harmless",
    );
    expect(risk({ kind: "key", key: "return" })).toBe("judge");
    expect(risk({ kind: "key", key: "down", modifiers: ["cmd"] })).toBe("judge");
    expect(risk({ kind: "click", element: 1 })).toBe("judge");
    expect(risk({ kind: "type", element: 1, text: "weather" })).toBe("judge");
    expect(risk({ kind: "type", element: 1, text: "hello\n" })).toBe("confirm");
    expect(risk({ kind: "set", element: 2, value: "hunter2" })).toBe("confirm");
  });
});
