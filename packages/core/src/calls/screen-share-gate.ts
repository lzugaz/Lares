import { ClientError } from "../primitives/client-error.js";

export type ScreenShareRefusal = "no_vision" | "privacy_hosted";

/** Plain wording for a refusal; the apps translate it, the server sends it as is. */
export const SCREEN_SHARE_REFUSALS: Record<ScreenShareRefusal, string> = {
  no_vision:
    "This bot's model can't see images, so your screen isn't sent. Pick a model that can, or run a local vision model such as Qwen2.5-VL or Gemma 3.",
  privacy_hosted:
    "Privacy mode is on, so your screen can only go to a model on this computer or network. Pick a local vision model, or turn privacy mode off.",
};

/**
 * Whether a screen picture may go to a model. A model that can't take images gets none, and with
 * privacy mode on only a model served on this computer or network gets one.
 */
export function screenShareGate(model: {
  acceptsImages: boolean;
  privacyMode: boolean;
  servedLocally: boolean;
}): { ok: true } | { ok: false; reason: ScreenShareRefusal } {
  if (!model.acceptsImages) return { ok: false, reason: "no_vision" };
  if (model.privacyMode && !model.servedLocally) return { ok: false, reason: "privacy_hosted" };
  return { ok: true };
}

export class ScreenShareRefusedError extends ClientError {
  constructor(readonly reason: ScreenShareRefusal) {
    super("BAD_REQUEST", SCREEN_SHARE_REFUSALS[reason], `SCREEN_SHARE_${reason.toUpperCase()}`);
    this.name = "ScreenShareRefusedError";
  }
}
