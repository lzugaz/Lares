// One take with MediaRecorder, kept within the video limits.
import { VIDEO_MAX_SECONDS } from "@lares/contracts";

/** 1.6 Mbit/s with sound keeps a five minute take under the 64 MiB limit. */
const VIDEO_BITS_PER_SECOND = 1_500_000;
const AUDIO_BITS_PER_SECOND = 96_000;
// MP4 with H.264 first, which phones play. A bare "video/mp4" may be VP9 inside, which they do not.
const TYPES = ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4;codecs=avc1,opus", "video/webm"];

export interface Recording {
  stop(): void;
  /** Stops without handing over a file. */
  discard(): void;
}

export function canRecordVideo(): boolean {
  return typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
}

/**
 * Records `picture` with the microphone, which is opened here and closed when the take ends.
 * `done` gets the file, or null when nothing was recorded.
 */
export async function startRecording(
  picture: MediaStream,
  maxBytes: number,
  done: (file: File | null) => void,
): Promise<Recording> {
  const sound = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mimeType = TYPES.find((type) => MediaRecorder.isTypeSupported(type));
  const chunks: Blob[] = [];
  let size = 0;
  let discarded = false;
  const release = () => {
    for (const track of sound.getTracks()) track.stop();
  };
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(
      new MediaStream([...picture.getVideoTracks(), ...sound.getAudioTracks()]),
      {
        mimeType,
        videoBitsPerSecond: VIDEO_BITS_PER_SECOND,
        audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
      },
    );
    recorder.start(1000);
  } catch (error) {
    release();
    throw error;
  }
  const stop = () => {
    if (recorder.state !== "inactive") recorder.stop();
    release();
  };
  const timer = window.setTimeout(stop, VIDEO_MAX_SECONDS * 1000);
  recorder.ondataavailable = (event) => {
    chunks.push(event.data);
    size += event.data.size;
    // A server may allow less than five minutes of video; stop before the file is refused.
    if (size > maxBytes * 0.95) stop();
  };
  recorder.onstop = () => {
    window.clearTimeout(timer);
    release();
    if (discarded) return;
    const type = (recorder.mimeType || mimeType || "video/webm").split(";")[0]!;
    const extension = type === "video/mp4" ? "mp4" : "webm";
    done(size > 0 ? new File(chunks, `video-${Date.now()}.${extension}`, { type }) : null);
  };
  // Ending a screen share from the system's own control ends the take.
  for (const track of picture.getVideoTracks()) {
    track.addEventListener("ended", stop);
  }
  return {
    stop,
    discard() {
      discarded = true;
      window.clearTimeout(timer);
      stop();
      for (const track of picture.getTracks()) track.stop();
    },
  };
}
