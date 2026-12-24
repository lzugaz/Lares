import { CALL_CLIENT_NONCE_PREFIX } from "@lares/core";
import { describe, expect, it, vi } from "vitest";
import { answersCall } from "./run-assembly-capabilities.js";

describe("answersCall", () => {
  const answers = (clientNonce: string | null, trigger = "user") =>
    answersCall(
      { prisma: { message: { findUnique: vi.fn(async () => ({ clientNonce })) } } } as never,
      { trigger, sourceMessageId: "message-1" } as never,
    );

  it("is only true for a turn said on a call", async () => {
    expect(await answers(`${CALL_CLIENT_NONCE_PREFIX}1`)).toBe(true);
    expect(await answers("typed-1")).toBe(false);
    expect(await answers(null)).toBe(false);
    expect(await answers(`${CALL_CLIENT_NONCE_PREFIX}1`, "routine")).toBe(false);
  });
});
