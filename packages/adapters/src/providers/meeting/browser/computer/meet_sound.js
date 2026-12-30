// Takes a copy of the sound other people send over WebRTC, as 16 kHz mono PCM, for the recorder to
// collect. It only listens: nothing is played and nothing is sent. Works on any WebRTC meeting page.
(() => {
  if (window.__laresSound || !window.RTCPeerConnection) return;
  const RATE = 16000;
  // Unclaimed sound is dropped past a minute, so a stalled recorder cannot fill memory.
  const MAX_PENDING = RATE * 60;
  const seen = new WeakSet();
  let context;
  let input;
  let pending = [];
  let pendingSamples = 0;
  const listen = () => {
    if (context) return;
    context = new AudioContext({ sampleRate: RATE });
    // A script processor needs no module to load, which a page's security policy could refuse.
    input = context.createScriptProcessor(4096, 1, 1);
    input.onaudioprocess = (event) => {
      const floats = event.inputBuffer.getChannelData(0);
      const samples = new Int16Array(floats.length);
      for (let i = 0; i < floats.length; i += 1) {
        samples[i] = Math.max(-1, Math.min(1, floats[i])) * 32767;
      }
      pending.push(samples);
      pendingSamples += samples.length;
      while (pendingSamples > MAX_PENDING) pendingSamples -= pending.shift().length;
    };
    const silent = context.createGain();
    silent.gain.value = 0;
    input.connect(silent).connect(context.destination);
  };
  const add = (track) => {
    if (track.kind !== "audio" || seen.has(track)) return;
    seen.add(track);
    listen();
    const stream = new MediaStream([track]);
    // Chrome feeds a remote track to WebAudio only while a media element also holds it.
    const holder = new Audio();
    holder.muted = true;
    holder.srcObject = stream;
    holder.autoplay = true;
    context.createMediaStreamSource(stream).connect(input);
    context.resume();
  };
  const Native = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends Native {
    constructor(...args) {
      super(...args);
      this.addEventListener("track", (event) => add(event.track));
    }
  };
  window.__laresSound = {
    /** The sound since the last call, as base64 little-endian 16-bit samples. */
    take() {
      const bytes = new Uint8Array(pendingSamples * 2);
      let at = 0;
      for (const samples of pending) {
        bytes.set(new Uint8Array(samples.buffer), at);
        at += samples.byteLength;
      }
      pending = [];
      pendingSamples = 0;
      let text = "";
      for (let i = 0; i < bytes.length; i += 32768) {
        text += String.fromCharCode(...bytes.subarray(i, i + 32768));
      }
      return btoa(text);
    },
  };
})();
