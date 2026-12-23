import { bestEffort } from "@lares/logging/best-effort";
import { useEffect, useState } from "react";

/** How loud the microphone is right now, 0 to 1, so the person sees they are heard. */
export function useMicLevel(active: boolean): number {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!active) return;
    let done = false;
    let release = () => {};
    async function watch() {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      let next = 0;
      const tick = () => {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) sum += ((sample - 128) / 128) ** 2;
        // Rounded, so a quiet room does not redraw the bar every frame.
        setLevel(Math.round(Math.min(1, Math.sqrt(sum / samples.length) * 6) * 10) / 10);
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
