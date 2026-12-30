// What the composer needs to know about a video before and while it is sent.
import { useSyncExternalStore } from "react";

/** A video that answers nothing about itself is left for the server to judge. */
const PROBE_TIMEOUT_MS = 10_000;

/** A video's length in seconds, or null when this browser cannot tell. */
export function videoSeconds(file: Blob): Promise<number | null> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  return new Promise<number | null>((resolve) => {
    const done = (seconds: number | null) => {
      window.clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute("src");
      URL.revokeObjectURL(url);
      resolve(seconds);
    };
    const timer = window.setTimeout(() => done(null), PROBE_TIMEOUT_MS);
    video.onloadedmetadata = () => done(Number.isFinite(video.duration) ? video.duration : null);
    video.onerror = () => done(null);
    video.preload = "metadata";
    video.src = url;
  });
}

const seeking = new WeakSet<HTMLVideoElement>();

/**
 * Tells a player's length, from `loadedmetadata` and `durationchange`. A WebM just recorded has
 * none until its end has been looked for.
 */
export function readDuration(video: HTMLVideoElement, tell: (seconds: number) => void): void {
  if (video.duration === Number.POSITIVE_INFINITY) {
    seeking.add(video);
    video.currentTime = Number.MAX_SAFE_INTEGER;
    return;
  }
  if (!Number.isFinite(video.duration)) return;
  if (seeking.delete(video)) video.currentTime = 0.1;
  tell(video.duration);
}

const progress = new WeakMap<Blob, number>();
const listeners = new Set<() => void>();

/** How much of a file has been sent, from 0 to 1; undefined while it is not being sent. */
export function setUploadProgress(file: Blob, sent: number | undefined): void {
  if (sent === undefined) progress.delete(file);
  else progress.set(file, sent);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useUploadProgress(file: Blob): number | undefined {
  return useSyncExternalStore(subscribe, () => progress.get(file));
}
