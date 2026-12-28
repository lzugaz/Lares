import { bestEffort } from "@lares/logging/best-effort";
import { useEffect, useState } from "react";
import { chosenMicrophone, loudness } from "../../lib/calls/dictation-engine";

/** How loud the microphone is right now, 0 to 1, so the person sees they are heard. */
export function useMicLevel(active: boolean): number {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!active) return;
    let done = false;
    let release = () => {};
    async function watch() {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          ...(chosenMicrophone() ? { deviceId: { ideal: chosenMicrophone() } } : {}),
        },
      });
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      let next = 0;
      const tick = () => {
        // A root, so quiet speech visibly moves it; rounded, so a quiet room does not redraw.
        setLevel(Math.round(Math.min(1, Math.sqrt(loudness(analyser, samples) * 8)) * 10) / 10);
        next = requestAnimationFrame(tick);
      };
      tick();
      release = () => {
        cancelAnimationFrame(next);
        for (const track of stream.getTracks()) track.stop();
        void context.close();
      };
      if (done) release();
    }
    // The meter is a nicety: listening itself reports a microphone that cannot be opened.
    void bestEffort("watch the microphone level", watch());
    return () => {
      done = true;
      release();
      setLevel(0);
    };
  }, [active]);
  return level;
}
