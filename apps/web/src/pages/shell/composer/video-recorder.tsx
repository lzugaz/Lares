// Record a video for the chat from the camera, or from the screen. The camera is on only while
// this dialog is open and nothing is kept until Record is pressed.
import { useNow } from "@lares/chat-ui/hooks";
import { videoClock } from "@lares/contracts";
import { bestEffort } from "@lares/logging/best-effort";
import { Button, Dialog, DialogContent, DialogTitle } from "@lares/ui-web";
import { useLingui } from "@lingui/react/macro";
import { MonitorUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Notice } from "../../../components/Notice";
import { readDuration } from "../../../lib/composer/video-attachment";
import type { Recording } from "../../../lib/composer/video-recording";
import { startRecording } from "../../../lib/composer/video-recording";

export function VideoRecorder({
  maxBytes,
  onSend,
  onClose,
}: {
  maxBytes: number;
  onSend: (file: File) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const [camera, setCamera] = useState<MediaStream | null>(null);
  const [screen, setScreen] = useState<MediaStream | null>(null);
  const stream = screen ?? camera;
  const [failed, setFailed] = useState(false);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const now = useNow(recording ? 500 : null);
  const [taken, setTaken] = useState<{ file: File; url: string } | null>(null);
  const preview = useRef<HTMLVideoElement>(null);
  const recorder = useRef<Recording | null>(null);
  const starting = useRef(false);
  const open = useRef(true);

  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      recorder.current?.discard();
    };
  }, []);

  // The camera is held only while there is something to preview or record.
  const wanted = !taken && !failed && !screen;
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    let opened: MediaStream | null = null;
    navigator.mediaDevices
      .getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } })
      .then((media) => {
        if (gone) return stopTracks(media);
        opened = media;
        setCamera(media);
      })
      .catch(() => {
        if (!gone) setFailed(true);
      });
    return () => {
      gone = true;
      stopTracks(opened);
      setCamera(null);
    };
  }, [wanted]);

  useEffect(() => {
    if (preview.current) preview.current.srcObject = stream;
  }, [stream]);

  useEffect(() => () => void (taken && URL.revokeObjectURL(taken.url)), [taken]);

  async function record(media: MediaStream) {
    if (starting.current || recorder.current) return;
    starting.current = true;
    try {
      const next = await startRecording(media, maxBytes, (file) => {
        recorder.current = null;
        stopTracks(media);
        if (!open.current) return;
        setRecording(null);
        setScreen(null);
        setCamera(null);
        if (file) setTaken({ file, url: URL.createObjectURL(file) });
        else setFailed(true);
      });
      if (!open.current) return next.discard();
      recorder.current = next;
      setStartedAt(Date.now());
      setRecording(next);
    } catch {
      stopTracks(media);
      if (open.current) {
        setScreen(null);
        setCamera(null);
        setFailed(true);
      }
    } finally {
      starting.current = false;
    }
  }

  async function recordScreen() {
    let shared: MediaStream;
    try {
      // Needs the click itself, so nothing is awaited before it.
      shared = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    } catch {
      return; // The picker was closed.
    }
    if (!open.current) return stopTracks(shared);
    // A computer with no camera can still record its screen.
    setFailed(false);
    setScreen(shared);
    await record(shared);
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex w-[min(640px,94vw)] flex-col gap-3 sm:max-w-none">
        <DialogTitle>{t`Record video`}</DialogTitle>
        <div className="relative aspect-video overflow-hidden rounded-xl bg-muted">
          {taken ? (
            // Its own element: a preview reused here would keep showing the camera's stream.
            // biome-ignore lint/a11y/useMediaCaption: A recording just made has no captions.
            <video
              key="taken"
              src={taken.url}
              controls
              playsInline
              // A take has no length in its header; finding it makes the player seekable.
              onLoadedMetadata={(event) => readDuration(event.currentTarget, () => {})}
              onDurationChange={(event) => readDuration(event.currentTarget, () => {})}
              className="size-full object-contain"
            />
          ) : (
            <video
              key="live"
              ref={preview}
              autoPlay
              muted
              playsInline
              className={`size-full object-contain ${screen ? "" : "-scale-x-100"}`}
            />
          )}
          {recording ? (
            <span
              role="timer"
              className="absolute bottom-2 start-2 rounded-md bg-background px-1.5 py-0.5 text-label tabular-nums text-foreground"
            >
              {videoClock(Math.max(0, now - startedAt) / 1000)}
            </span>
          ) : null}
        </div>
        {failed ? (
          <Notice tone="error">
            {t`Lares could not use the camera or microphone. Allow them for this app, then try again.`}
          </Notice>
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {taken ? (
            <>
              <Button variant="ghost" onClick={() => setTaken(null)}>{t`Discard`}</Button>
              <Button onClick={() => onSend(taken.file)}>{t`Send`}</Button>
            </>
          ) : recording ? (
            <Button onClick={() => recording.stop()}>{t`Stop`}</Button>
          ) : (
            <>
              {typeof navigator.mediaDevices.getDisplayMedia === "function" ? (
                <Button
                  variant="ghost"
                  className="me-auto"
                  onClick={() => void bestEffort("Share the screen", recordScreen())}
                >
                  <MonitorUp size={16} strokeWidth={1.8} />
                  {t`Record screen`}
                </Button>
              ) : null}
              {failed ? (
                <Button onClick={() => setFailed(false)}>{t`Try again`}</Button>
              ) : (
                <Button
                  disabled={!stream}
                  onClick={() => stream && void bestEffort("Record a video", record(stream))}
                >
                  {t`Record`}
                </Button>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function stopTracks(stream: MediaStream | null) {
  for (const track of stream?.getTracks() ?? []) track.stop();
}
