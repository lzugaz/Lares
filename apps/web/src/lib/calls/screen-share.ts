import type { ProductEvent } from "@lares/contracts";
import { SCREEN_SHARE_MAX_FRAME_BYTES } from "@lares/contracts";
import {
  createFrameThrottle,
  fitScreenFrame,
  frameSignature,
  SCREEN_SHARE_JPEG_QUALITY,
  SCREEN_SHARE_MIN_INTERVAL_MS,
  SCREEN_SHARE_SIGNATURE_SIDE,
} from "@lares/core";
import { bestEffort } from "@lares/logging/best-effort";
import { t } from "@lingui/core/macro";
import { useSyncExternalStore } from "react";
import { rpc } from "../query/rpc.js";
import { errorText } from "../query/user-error";

type Chat = { botId: string } | { groupId: string };

export interface ScreenShareState {
  status: "idle" | "starting" | "sharing";
  /** Why a share did not start or ended, in words for the person. */
  notice: string;
  /** People in this chat, other than the sharer's own tabs, who are sharing now. */
  others: readonly string[];
}

const IDLE: ScreenShareState = { status: "idle", notice: "", others: [] };
let current = IDLE;
const watchers = new Set<() => void>();
let session: { chat: Chat; stream: MediaStream; timer: ReturnType<typeof setInterval> } | null =
  null;

function set(patch: Partial<ScreenShareState>) {
  current = { ...current, ...patch };
  for (const watcher of watchers) watcher();
}

export function useScreenShare(): ScreenShareState {
  return useSyncExternalStore(
    (watcher) => {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    () => current,
  );
}

/** Group members see who is sharing from a content-free marker on the thread. */
export function noteScreenShareEvent(event: ProductEvent): void {
  const marker = event.type === "thread.meta" ? event.payload.screenShare : undefined;
  if (!marker || typeof marker !== "object") return;
  const { userId, sharing } = marker as { userId?: unknown; sharing?: unknown };
  if (typeof userId !== "string") return;
  const others = current.others.filter((id) => id !== userId);
  set({ others: sharing === true ? [...others, userId] : others });
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

function drawTo(video: HTMLVideoElement, width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context?.drawImage(video, 0, 0, width, height);
  return { canvas, context };
}

/**
 * Asks for a screen, window or tab, then sends a frame only when the picture changed meaningfully,
 * never faster than every couple of seconds. Frames go to the server and nowhere else: the
 * page keeps none.
 */
export async function startScreenShare(chat: Chat): Promise<void> {
  if (session || current.status === "starting") return;
  set({ status: "starting", notice: "" });
  let stream: MediaStream | undefined;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    // Refused here, in plain words, when the bot's model cannot see it or privacy mode forbids it.
    await rpc.threads.shareScreen({ ...chat, state: "start" });
    const video = document.createElement("video");
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    const throttle = createFrameThrottle();
    let sending = false;
    const tick = async () => {
      if (sending || !video.videoWidth) return;
      const side = SCREEN_SHARE_SIGNATURE_SIDE * 2;
      const small = drawTo(video, side, side).context?.getImageData(0, 0, side, side);
      if (!small || !throttle.shouldSend(frameSignature(small.data, side, side), Date.now()))
        return;
      sending = true;
      try {
        const size = fitScreenFrame(video.videoWidth, video.videoHeight);
        const blob = await new Promise<Blob | null>((resolve) =>
          drawTo(video, size.width, size.height).canvas.toBlob(
            resolve,
            "image/jpeg",
            SCREEN_SHARE_JPEG_QUALITY,
          ),
        );
        if (!blob || blob.size > SCREEN_SHARE_MAX_FRAME_BYTES || !session) return;
        await rpc.threads.shareScreen({
          ...chat,
          state: "frame",
          frame: toBase64(new Uint8Array(await blob.arrayBuffer())),
        });
      } catch (error) {
        stopScreenShare(errorText(error, t`Screen sharing stopped`));
      } finally {
        sending = false;
      }
    };
    // The picker's own Stop button ends the track.
    stream.getVideoTracks()[0]?.addEventListener("ended", () => stopScreenShare());
    session = {
      chat,
      stream,
      timer: setInterval(() => void tick(), Math.min(SCREEN_SHARE_MIN_INTERVAL_MS / 4, 500)),
    };
    set({ status: "sharing" });
  } catch (error) {
    for (const track of stream?.getTracks() ?? []) track.stop();
    // Closing the picker is a choice, not a failure.
    const cancelled = error instanceof DOMException && error.name === "NotAllowedError";
    set({
      status: "idle",
      notice: cancelled ? "" : errorText(error, t`Could not share your screen`),
    });
  }
}

/** Ends the share, here and on the server, which forgets the frames it held. */
export function stopScreenShare(notice = ""): void {
  if (!session) return;
  const { chat, stream, timer } = session;
  session = null;
  clearInterval(timer);
  for (const track of stream.getTracks()) track.stop();
  set({ status: "idle", notice });
  void bestEffort("stop screen share", rpc.threads.shareScreen({ ...chat, state: "stop" }));
}

if (typeof window !== "undefined") window.addEventListener("pagehide", () => stopScreenShare());
