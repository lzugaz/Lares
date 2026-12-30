// The buttons that put something into a message: a file, or a video recorded on the spot.
import { Button } from "@lares/ui-web";
import { useLingui } from "@lingui/react/macro";
import { Camera, Plus } from "lucide-react";
import type { Ref, RefObject } from "react";
import { useState } from "react";
import { attachmentPickerAccept } from "../../../lib/composer/attachment-picker-accept";
import { canRecordVideo } from "../../../lib/composer/video-recording";
import { VideoRecorder } from "./video-recorder";

const ATTACHMENT_ACCEPT = attachmentPickerAccept(navigator.userAgent);
const BUTTON_CLASS =
  "shrink-0 rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground";

export function ComposerAttach({
  buttonsRef,
  className,
  disabled,
  videoMaxBytes,
  fileInputRef,
  onPickFiles,
  onSendVideo,
}: {
  buttonsRef: Ref<HTMLDivElement>;
  className: string;
  disabled?: boolean;
  videoMaxBytes: number;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onPickFiles: (files: FileList | null) => void;
  /** False when the message cannot take it, which leaves the recorder open. */
  onSendVideo: (file: File) => boolean;
}) {
  const { t } = useLingui();
  const [recording, setRecording] = useState(false);
  return (
    <div ref={buttonsRef} className={`col-start-1 flex shrink-0 items-center ${className}`}>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ATTACHMENT_ACCEPT}
        className="hidden"
        onChange={(event) => onPickFiles(event.target.files)}
      />
      <Button
        variant="ghost"
        size="icon"
        aria-label={t`Attach file`}
        disabled={disabled}
        onClick={() => fileInputRef.current?.click()}
        className={BUTTON_CLASS}
      >
        <Plus size={16} strokeWidth={2} />
      </Button>
      {canRecordVideo() ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label={t`Record video`}
          disabled={disabled}
          onClick={() => setRecording(true)}
          className={BUTTON_CLASS}
        >
          <Camera size={16} strokeWidth={1.8} />
        </Button>
      ) : null}
      {recording ? (
        <VideoRecorder
          maxBytes={videoMaxBytes}
          onSend={(file) => {
            if (onSendVideo(file)) setRecording(false);
          }}
          onClose={() => setRecording(false)}
        />
      ) : null}
    </div>
  );
}
