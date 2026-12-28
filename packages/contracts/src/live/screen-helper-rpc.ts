import { eventIterator, oc } from "@orpc/contract";
import { z } from "zod";
import { Id } from "../ids.js";

/** One thing being done on the person's computer, as data the app words in their language. */
export const ScreenHelperStep = z.object({
  kind: z.enum([
    "open",
    "url",
    "key",
    "type",
    "scroll",
    "close",
    "minimize",
    "look",
    "click",
    "set",
    "menu",
    "drag",
    "point",
  ]),
  /** The app it is done in, or the one opened. */
  app: z.string().optional(),
  /** What is pressed, typed, clicked or opened. */
  detail: z.string().optional(),
});
export type ScreenHelperStep = z.infer<typeof ScreenHelperStep>;

/** Why a request stopped. Each has its own words and, where one exists, the button that fixes it. */
export const ScreenHelperProblem = z.enum([
  /** This computer is not connected, or using it is turned off. */
  "computer",
  /** macOS has not allowed Accessibility and Screen Recording. */
  "permission",
  "locked",
  /** The screen driver could not be fetched or started. */
  "setup",
  /** The desktop app is too old to do this. */
  "update",
  "no_window",
  "no_field",
  "not_opened",
  /** Windows would not start the program that reads windows. */
  "screen_blocked",
  /** The window runs as administrator and takes no input. */
  "admin_window",
  "not_front",
  "no_browser",
  /** The step was sent and nothing on the screen changed. */
  "no_effect",
  "not_installed",
  /** An approval rule blocks using this computer. */
  "blocked",
  "model",
  "model_access",
  "model_consent",
  "model_failed",
  "privacy",
  "no_pictures",
  "failed",
]);
export type ScreenHelperProblem = z.infer<typeof ScreenHelperProblem>;

export const ScreenHelperEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("step"), step: ScreenHelperStep }),
  /** Nothing happens until `answer` allows it; unanswered, it is refused. */
  z.object({ type: z.literal("ask"), askId: Id, steps: z.array(ScreenHelperStep) }),
  z.object({ type: z.literal("text"), text: z.string() }),
  /** `text` is absent when what was done speaks for itself. */
  z.object({
    type: z.literal("done"),
    text: z.string().optional(),
    declined: z.boolean().optional(),
    /** The last step was sent and could not be seen to work. */
    unchecked: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("failed"),
    problem: ScreenHelperProblem,
    /** The app that is not installed, or what the computer said. */
    detail: z.string().optional(),
  }),
  z.object({ type: z.literal("alive") }),
]);
export type ScreenHelperEvent = z.infer<typeof ScreenHelperEvent>;

const SCREEN_HELPER_MAX_TEXT = 4_000;
export const SCREEN_HELPER_MAX_EARLIER = 6;
/** What is kept of the steps an earlier request took. */
export const SCREEN_HELPER_MAX_EARLIER_STEPS = 60;

export const ScreenHelperInput = z.object({
  text: z.string().trim().min(1).max(SCREEN_HELPER_MAX_TEXT),
  /** Null for the computer this server itself runs on. */
  deviceId: z.string().min(1).max(64).nullable(),
  /** What was asked and answered since the box opened, oldest first. */
  earlier: z
    .array(
      z.object({
        asked: z.string().max(4_000),
        answered: z.string().max(4_000),
        did: z.array(ScreenHelperStep).max(SCREEN_HELPER_MAX_EARLIER_STEPS).optional(),
        /** The person changed or paused it before it was done. */
        stopped: z.boolean().optional(),
      }),
    )
    .max(SCREEN_HELPER_MAX_EARLIER)
    .optional(),
  /** The last of `earlier` was paused while the person used their computer, and goes on now. */
  continuing: z.boolean().optional(),
  /** The window in front as a base64 JPEG, for a question where the screen can't be read live. */
  picture: z.string().max(4_000_000).optional(),
});
export type ScreenHelperInput = z.infer<typeof ScreenHelperInput>;

export const screenHelperRpc = {
  screenHelper: {
    /**
     * Does one request on the caller's own computer and streams what happens. It belongs to no
     * bot and writes to no chat; closing the stream stops it.
     */
    run: oc.input(ScreenHelperInput).output(eventIterator(ScreenHelperEvent)),
    /**
     * Has a model that runs on the person's own hardware ready before they finish asking. Does
     * nothing for any other model, and nothing on the computer.
     */
    prepare: oc
      .input(ScreenHelperInput.pick({ deviceId: true }))
      .output(z.object({ ok: z.literal(true) })),
    answer: oc
      .input(z.object({ askId: Id, allow: z.boolean() }))
      .output(z.object({ ok: z.literal(true) })),
  },
};
