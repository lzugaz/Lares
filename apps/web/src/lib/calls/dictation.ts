import type { QuietGap } from "@lares/core";
import {
  cancelResponseBody,
  combineTranscript,
  createNearVoiceActivity,
  createVoiceActivity,
  endOfTurnSilenceMs,
  isAbortError,
  normalizedTranscript,
  quietFor,
  VOICE_RESPONSE_TIMEOUT_MS,
  withAbort,
} from "@lares/core";
import { t } from "@lingui/core/macro";
import { desktopBridge } from "../platform/desktop.js";
import { selectedSpaceId, withSpaceHeaders } from "../query/rpc.js";
import { errorText, voiceAccountErrorText } from "../query/user-error.js";
import type { SpeechRecognitionLike } from "./dictation-engine.js";
import {
  audioContextCtor,
  loudness,
  openMicrophone,
  recognitionLanguage,
  speechRecognitionCtor,
  transcriptionLanguage,
  usesServerDictation,
  webSpeechAvailable,
  webSpeechNeedsServerFallback,
} from "./dictation-engine.js";
import {
  logHearing,
  microphoneError,
  noTranscriberMessage,
  unheard,
} from "./dictation-messages.js";
import { blobToBase64, readTranscriptionBody } from "./transcription-body.js";
import { ensureVoiceConsent, invalidateVoiceConsent } from "./voice-consent.js";

export {
  transcriptionLanguage,
  usesServerDictation,
  webSpeechAvailable,
  webSpeechNeedsServerFallback,
} from "./dictation-engine.js";

export type DictationMode = "hold" | "endpoint";

export type DictationSnapshot = {
  status: "idle" | "listening" | "transcribing";
  transcript: string;
  error?: string;
  /** This attempt was lost, not the microphone: listening again is worth it. */
  retryable?: boolean;
  /** The microphone gave no sound at all, so choosing another one is what helps. */
  silentMicrophone?: boolean;
};

const IDLE: DictationSnapshot = { status: "idle", transcript: "" };
/**
 * Chrome reports interim words late and finalises a phrase at a breath, so its quiet gap stays
 * long unless the words end like a finished sentence.
 */
const WEB_SPEECH_SILENCE_MS = 1_200;
const WEB_SPEECH_FINISHED_MS = 800;
const ENDPOINT_TICK_MS = 80;
/** Each result came after its words, so a whole request needs only this long without another. */
const WEB_SPEECH_WHOLE_MS = 400;
/** How long a recognizer that was told to stop has to hand over the last words. */
const WEB_SPEECH_LAST_WORDS_MS = 1_500;
/** Silence that starts transcribing a finished-sounding turn before it has formally ended. */
const EARLY_TRANSCRIBE_MS = 320;
/** How much new speech a running caption waits for before it is transcribed again. */
const PARTIAL_EVERY_MS = 1_500;
/** A transcriber slower than this would only queue captions ahead of the turn itself. */
const PARTIAL_BUDGET_MS = 1_500;
/** How often a recording nobody has spoken into starts over, so it does not fill with silence. */
const UNHEARD_RESTART_MS = 2_000;
const NEAR_LEVEL_FADE = 0.9;
/** Under this a microphone gives nothing, not even the noise of a quiet room. */
const FLAT_LEVEL = 0.0001;
export const MAX_ENDPOINT_RECORDING_MS = 30_000;

/**
 * Web Speech ends the session on its own, and every start() plays the recognizer's tone.
 * When the browser cannot hold the microphone the sessions end the moment they begin, so
 * an immediate restart turns into a stream of beeps. Back off, then hand the microphone
 * over instead of hammering it.
 */
export { noTranscriberMessage };

const RESTART_SHORT_SESSION_MS = 400;
const RESTART_BACKOFF_AFTER = 2;
const RESTART_BACKOFF_MS = 900;
const RESTART_GIVE_UP_AFTER = 4;

export class Dictation {
  private snapshot: DictationSnapshot = IDLE;
  private watchers = new Set<(s: DictationSnapshot) => void>();
  private recognition: SpeechRecognitionLike | null = null;
  private media: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private token = 0;
  private silenceTimer: ReturnType<typeof setTimeout> | undefined;
  private restartTimer: ReturnType<typeof setTimeout> | undefined;
  private requestCallId: string | undefined;
  private transcribeAbort: AbortController | null = null;
  private audioContext: AudioContext | null = null;
  private vadTimer: ReturnType<typeof setInterval> | undefined;
  private speechSamples = 0;
  private sampleInput: (() => boolean) | undefined;
  /** Energy in this recording. A Web Speech prefix is not energy and must not start this true. */
  private heardSpeech = false;
  /** Silence may end an endpoint turn: prior text, or energy in this recording. */
  private endpointArmed = false;
  private onFinal: ((text: string) => void) | null = null;
  /** A turn that ends without words is reported in hold mode too. */
  private reportEmpty = false;
  /** How long an endpoint turn waits for a first voice before it says nothing was heard. */
  private unheardMs: number | undefined;
  private unheardTimer: ReturnType<typeof setTimeout> | undefined;
  /** When a voice was last heard in this turn, for how long it took to act on it. */
  private voiceAt = 0;
  /** The loudest this turn got, the microphone's name, and how its words were fetched. */
  private peak = 0;
  private microphone = "";
  private transcription: "none" | "ok" | "failed" | "timed-out" = "none";
  private audioState = "none";
  /** A turn whose end still has to be written to the desktop log. */
  private unlogged = false;
  /** Mode of the running session: an endpoint turn reports back even without words. */
  private mode: DictationMode | null = null;
  /** The call's open microphone, kept across turns so no word is lost while it reopens. */
  /** How loud the caller has been this call, once they have spoken. */
  private callerLevel: number | undefined;
  private held: { callId: string; stream: MediaStream } | null = null;
  /** Set while listening over a reply: only a voice that stands calls it and starts the turn. */
  private interrupt: (() => void) | null = null;
  /** Whether this recording may be transcribed before it ends. */
  private partials: boolean | "pause" = false;
  private near = false;
  /** How loud the person is with `near`, which leaves the microphone's own gain off. */
  private nearLevel: number | undefined;
  /** Words carried into this recording from the recognizer that handed over to it. */
  private prefix = "";
  /** The turn transcribed ahead of its end; stale once the caller speaks again. */
  private early: {
    voiced: number;
    text: Promise<string | null>;
    said: string;
    whole: boolean;
  } | null = null;
  private complete: ((text: string) => boolean) | null = null;
  private partialAbort: AbortController | null = null;
  /** Readings holding a voice in this recording. */
  private voiced = 0;

  subscribe(fn: (s: DictationSnapshot) => void): () => void {
    this.watchers.add(fn);
    fn(this.snapshot);
    return () => {
      this.watchers.delete(fn);
    };
  }

  get state(): DictationSnapshot {
    return this.snapshot;
  }

  get recording(): boolean {
    return this.media?.state === "recording";
  }

  /** A recorder still acquiring its track or capturing, not flushing its last audio. */
  get recordingOrStarting(): boolean {
    return this.recording || (!this.media && this.snapshot.status === "listening");
  }

  /** A reply starts while already listening: only a voice that stands over it counts now. */
  playbackStarted(onVoice: () => void): void {
    // Whoever is already speaking keeps their turn.
    if (this.mode === "endpoint" && !this.endpointArmed) this.interrupt = onVoice;
  }

  /** The reply stopped on its own: keep listening, now to anyone who speaks. */
  playbackEnded(): void {
    this.interrupt = null;
  }

  /** The call is over: let go of its microphone. */
  release(): void {
    this.stop("cancel");
    this.callerLevel = undefined;
    for (const track of this.held?.stream.getTracks() ?? []) track.stop();
    this.held = null;
  }

  private set(next: DictationSnapshot) {
    if (next.status === "idle" && this.unlogged) {
      this.unlogged = false;
      logHearing({
        audio: this.audioState,
        microphone: Boolean(this.microphone),
        peak: Number(this.peak.toFixed(4)),
        transcription: this.transcription,
        sinceVoiceMs: this.voiceAt ? Date.now() - this.voiceAt : null,
      });
    }
    this.snapshot = next;
    for (const watcher of [...this.watchers]) watcher(next);
  }

  stop(reason: "submit" | "cancel" | "replace" = "cancel") {
    this.token += 1;
    this.transcribeAbort?.abort();
    this.transcribeAbort = null;
    this.stopVad();
    clearTimeout(this.silenceTimer);
    this.silenceTimer = undefined;
    clearTimeout(this.restartTimer);
    this.restartTimer = undefined;
    const rec = this.recognition;
    this.recognition = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        if (reason === "submit") rec.stop();
        else rec.abort();
      } catch {
        // already stopped
      }
    }
    const media = this.media;
    this.media = null;
    if (media && media.state !== "inactive") {
      try {
        media.stop();
      } catch {
        // already stopped
      }
    }
    this.chunks = [];
    this.speechSamples = 0;
    this.heardSpeech = false;
    this.endpointArmed = false;
    this.onFinal = null;
    this.mode = null;
    this.reportEmpty = false;
    this.unheardMs = undefined;
    clearTimeout(this.unheardTimer);
    this.unheardTimer = undefined;
    this.interrupt = null;
    this.partials = false;
    this.prefix = "";
    this.early = null;
    this.partialAbort?.abort();
    this.partialAbort = null;
    this.voiced = 0;
    if (this.snapshot.status !== "idle" || this.snapshot.error) this.set(IDLE);
  }

  async listen(opts: {
    mode: DictationMode;
    callId?: string;
    transcribe?: boolean;
    autoLanguage?: boolean;
    /** The quiet gap; without one it follows how finished the turn sounds. */
    endpointMs?: QuietGap;
    /** Listen over a playing reply, and call this once the caller clearly speaks. */
    onVoice?: () => void;
    /**
     * Transcribe as the caller speaks, or only from each pause; only for a transcriber that
     * costs nothing to repeat.
     */
    partials?: boolean | "pause";
    /** Hear only the person at the microphone, not others talking in the room. */
    near?: boolean;
    /** Whether these words are a whole request already, so the quiet gap need not run out. */
    complete?: (text: string) => boolean;
    /** Give up, and say so, when an endpoint turn has heard no voice after this long. */
    unheardMs?: number;
    /** Call `onFinal("")` for a turn without words in hold mode as well. */
    reportEmpty?: boolean;
    onFinal: (text: string) => void;
  }): Promise<void> {
    this.stop("replace");
    this.requestCallId = opts.callId;
    const mine = this.token;
    const spaceId = selectedSpaceId();
    if (opts.autoLanguage && opts.transcribe === false) {
      this.set({
        ...IDLE,
        error: t`Connect a voice provider that transcribes, or turn off automatic language detection in Voice settings.`,
      });
      return;
    }
    this.onFinal = opts.onFinal;
    this.mode = opts.mode;
    this.interrupt = opts.onVoice ?? null;
    this.partials = opts.partials ?? false;
    this.near = Boolean(opts.near);
    this.complete = opts.complete ?? null;
    this.unheardMs = opts.unheardMs;
    this.reportEmpty = Boolean(opts.reportEmpty);
    this.voiceAt = 0;
    this.peak = 0;
    this.microphone = "";
    this.transcription = "none";
    this.audioState = "none";
    this.unlogged = this.near;
    this.set({ status: "listening", transcript: "" });
    this.expectVoice();
    const transcribe = Boolean(opts.transcribe);
    // Desktop system speech is a fallback for an unconfigured transcription provider.
    // An unknown capability is not a refusal: a device whose browser cannot hold the
    // microphone open goes to the server even before the voice status has loaded.
    if (opts.autoLanguage || usesServerDictation(opts.transcribe)) {
      await this.listenRecorder(mine, opts.mode, opts.endpointMs, spaceId, opts.autoLanguage);
      return;
    }
    if (webSpeechAvailable()) {
      this.listenWebSpeech(opts.mode, opts.endpointMs, mine, transcribe, spaceId);
      return;
    }
    this.set({
      ...IDLE,
      error: desktopBridge()
        ? noTranscriberMessage()
        : t`This browser has no on-device dictation. Connect a voice provider with transcription, or use Chrome / the desktop app.`,
    });
  }

  private listenWebSpeech(
    mode: DictationMode,
    endpointMs: QuietGap | undefined,
    mine: number,
    transcribe: boolean,
    spaceId: string | null,
  ) {
    const Ctor = speechRecognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    let live = true;
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = recognitionLanguage();
    // Chrome numbers results per session, so a restart starts over: keep the earlier text.
    let carried = "";
    let sessionStartedAt = Date.now();
    let shortSessions = 0;
    let sessionHeardSpeech = false;
    rec.onresult = (event) => {
      if (!live || this.token !== mine) return;
      // Each result index is a separate phrase. Matching text within this session
      // may be a real repetition; only deduplicate against a previous session.
      const session = normalizedTranscript(
        Array.from(event.results, (result) => result?.[0]?.transcript ?? "").join(" "),
      );
      if (session.trim()) {
        sessionHeardSpeech = true;
        shortSessions = 0;
      }
      const transcript = combineTranscript(carried, session);
      this.set({ status: "listening", transcript });
      if (transcript) this.voiceAt = Date.now();
      if (this.mode !== "endpoint") return;
      // Every result means the caller was just heard, so the quiet gap is measured from
      // here. That includes Chrome finalising a phrase it already reported: its phrase
      // boundary is a breath, and the words repeat, so a window tied to new text alone
      // expires before Chrome opens its first interim for the rest of the sentence.
      if (!transcript) return;
      clearTimeout(this.silenceTimer);
      this.silenceTimer = setTimeout(
        () => {
          if (!live || this.token !== mine) return;
          this.finish(this.snapshot.transcript, mine);
        },
        (this.complete?.(transcript) ? WEB_SPEECH_WHOLE_MS : quietFor(endpointMs, transcript)) ??
          (/[.!?。！？]$/u.test(transcript) ? WEB_SPEECH_FINISHED_MS : WEB_SPEECH_SILENCE_MS),
      );
    };
    rec.onerror = (event) => {
      if (!live || this.token !== mine) return;
      if (event.error === "aborted" || event.error === "no-speech") return;
      if (webSpeechNeedsServerFallback(event.error, transcribe)) {
        live = false;
        this.fallbackToServer(rec, mine, mode, endpointMs, spaceId);
        return;
      }
      live = false;
      const code = event.error;
      this.set({
        ...IDLE,
        error:
          // macOS asks only once; after a refusal, only System Settings can allow it again.
          code === "not-allowed" && desktopBridge()?.speech
            ? t`Allow Lares to use Speech Recognition and the microphone in System Settings.`
            : code
              ? t`Dictation failed: ${code}`
              : t`Dictation failed.`,
      });
    };
    rec.onend = () => {
      if (!live || this.token !== mine) return;
      if (this.snapshot.status !== "listening") return;
      if (this.mode === "hold") {
        this.finish(this.snapshot.transcript, mine);
        return;
      }
      // Chrome ends the session on its own — after a pause, or its ~60s cap — and that
      // says nothing about whether the caller finished. Only the silence window above
      // ends an utterance; here we just pick the microphone back up — unless it keeps
      // ending straight away, which means the browser cannot hold the microphone at all.
      carried = this.snapshot.transcript;
      shortSessions =
        !sessionHeardSpeech && Date.now() - sessionStartedAt < RESTART_SHORT_SESSION_MS
          ? shortSessions + 1
          : 0;
      if (shortSessions >= RESTART_GIVE_UP_AFTER) {
        live = false;
        if (transcribe) {
          this.fallbackToServer(rec, mine, mode, endpointMs, spaceId);
          return;
        }
        this.releaseRecognition(rec);
        this.failListening(
          mine,
          t`The browser keeps dropping the microphone. Start dictation again to retry.`,
          { showError: true },
        );
        return;
      }
      const restart = () => {
        if (!live || this.token !== mine) return;
        try {
          sessionStartedAt = Date.now();
          sessionHeardSpeech = false;
          rec.start();
        } catch {
          this.set({ ...IDLE, error: t`Dictation ended unexpectedly.` });
        }
      };
      if (shortSessions >= RESTART_BACKOFF_AFTER) {
        this.restartTimer = setTimeout(restart, RESTART_BACKOFF_MS);
        return;
      }
      restart();
    };
    this.recognition = rec;
    try {
      sessionStartedAt = Date.now();
      rec.start();
    } catch {
      if (!live || this.token !== mine) return;
      if (transcribe) {
        live = false;
        this.fallbackToServer(rec, mine, mode, endpointMs, spaceId);
        return;
      }
      live = false;
      this.releaseRecognition(rec);
      this.set({ ...IDLE, error: t`Dictation failed.` });
    }
  }

  private fallbackToServer(
    rec: SpeechRecognitionLike,
    mine: number,
    mode: DictationMode,
    endpointMs: QuietGap | undefined,
    spaceId: string | null,
  ) {
    const recognized = normalizedTranscript(this.snapshot.transcript);
    this.releaseRecognition(rec);
    clearTimeout(this.silenceTimer);
    this.silenceTimer = undefined;
    if (this.token !== mine) return;
    this.set({ status: "listening", transcript: recognized });
    void this.listenRecorder(mine, this.mode ?? mode, endpointMs, spaceId);
  }

  private releaseRecognition(rec: SpeechRecognitionLike) {
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    if (this.recognition === rec) this.recognition = null;
    try {
      rec.abort();
    } catch {
      // already stopped
    }
  }

  /** Not `async`: a fresh grant must not arrive a tick later than the browser gives it. */
  private openStream(callId: string | undefined): Promise<MediaStream> {
    const held = this.held;
    if (held && held.callId === callId && held.stream.active !== false) {
      return Promise.resolve(held.stream);
    }
    for (const track of held?.stream.getTracks() ?? []) track.stop();
    this.held = null;
    return openMicrophone(this.near);
  }

  private async listenRecorder(
    mine: number,
    mode: DictationMode,
    endpointMs: QuietGap | undefined,
    spaceId: string | null,
    autoLanguage = false,
  ) {
    const endpoint = mode === "endpoint";
    // Only a call's turns keep the microphone open between them.
    const callId = endpoint ? this.requestCallId : undefined;
    let stream: MediaStream;
    try {
      stream = await this.openStream(callId);
    } catch (error) {
      this.failListening(mine, microphoneError(error));
      return;
    }
    const closeStream = () => {
      if (this.held?.stream === stream) return;
      for (const track of stream.getTracks()) track.stop();
    };
    if (this.token !== mine) {
      closeStream();
      return;
    }
    if (callId !== undefined) this.held = { callId, stream };
    this.microphone = stream.getAudioTracks?.()[0]?.label ?? "";
    // Without echo cancellation a playing reply would interrupt itself.
    const cancelsEcho = stream.getAudioTracks?.()[0]?.getSettings?.().echoCancellation !== false;
    // Prior text may end the turn on a quiet gap. It is not energy in this recording:
    // a silent fallback must not be uploaded on top of the Web Speech prefix.
    this.prefix = normalizedTranscript(this.snapshot.transcript);
    this.speechSamples = 0;
    this.heardSpeech = false;
    this.endpointArmed = this.prefix.length > 0;
    const context = { mine, spaceId, autoLanguage };
    const transcribeWhenStopped = () => {
      if (this.token === mine) this.sampleInput?.();
      closeStream();
      if (this.token !== mine) return;
      this.stopVad();
      void this.transcribeChunks(mine, spaceId, autoLanguage);
    };
    const record = () => {
      const recorder = new MediaRecorder(stream);
      this.media = recorder;
      this.chunks = [];
      recorder.ondataavailable = (event) => {
        if (this.token !== mine || this.media !== recorder) return;
        if (event.data.size) this.chunks.push(event.data);
      };
      recorder.onstop = transcribeWhenStopped;
      recorder.start(250);
    };
    const restart = () => {
      const unheard = this.media;
      record();
      // Dropped with its audio: nobody spoke into it.
      if (unheard) {
        unheard.ondataavailable = null;
        unheard.onstop = null;
      }
      try {
        unheard?.stop();
      } catch {
        // already stopped
      }
    };
    const monitoring = this.monitorInput(stream, context, {
      endpointMs,
      cancelsEcho,
      restart,
    });
    if (endpoint && !monitoring) {
      closeStream();
      this.failListening(
        mine,
        t`This browser can't detect when you stop talking. Use Chrome, the desktop app, or hold-to-talk in the composer.`,
      );
      return;
    }
    try {
      record();
      this.set({ ...this.snapshot });
    } catch (error) {
      const media = this.media;
      if (media) {
        media.ondataavailable = null;
        media.onstop = null;
      }
      this.media = null;
      closeStream();
      if (this.token !== mine) return;
      this.stopVad();
      this.failListening(mine, errorText(error, t`Dictation failed.`));
    }
  }

  /**
   * Watches the microphone level so a recording that never held a voice is not sent to a
   * transcription model, which invents text for silence. Endpoint mode also uses it to end the
   * turn after a quiet gap and to hear the caller over a playing reply; in hold mode the
   * caller's release ends the turn.
   */
  private monitorInput(
    stream: MediaStream,
    request: { mine: number; spaceId: string | null; autoLanguage: boolean },
    turn: {
      endpointMs: QuietGap | undefined;
      cancelsEcho: boolean;
      restart: () => void;
    },
  ): boolean {
    const Ctor = audioContextCtor();
    if (!Ctor) return false;
    const { mine } = request;
    try {
      const ctx = new Ctor();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);
      this.audioContext = ctx;
      if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
      this.audioState = ctx.state;
      const data = new Float32Array(analyser.fftSize);
      const near = this.near;
      const activity = near
        ? createNearVoiceActivity(this.nearLevel)
        : createVoiceActivity(this.callerLevel);
      let interrupts = false;
      this.sampleInput = () => {
        this.audioState = ctx.state;
        if (this.token !== mine || ctx.state !== "running") return false;
        this.speechSamples += 1;
        const playing = this.interrupt !== null;
        const level = loudness(analyser, data);
        this.peak = Math.max(this.peak, level);
        const heard = activity.hear(level, playing);
        if (heard.speaking && near && !playing)
          this.nearLevel = (this.nearLevel ?? level) * 0.9 + level * 0.1;
        else if (heard.speaking && !near && !playing)
          this.callerLevel = (this.callerLevel ?? level) * 0.9 + level * 0.1;
        interrupts = heard.interrupts && turn.cancelsEcho;
        // Over a reply a voice counts only once it has stood long enough to cut it off.
        const speech = playing ? interrupts : heard.speaking;
        if (speech) {
          this.voiceAt = Date.now();
          this.heardSpeech = true;
          this.endpointArmed = true;
        }
        return speech;
      };
      let silentFor = 0;
      let unheardFor = 0;
      let sinceCaption = 0;
      let captionMs = 0;
      let restarted = false;
      let startedAt = Date.now();
      this.vadTimer = setInterval(() => {
        const media = this.media;
        if (this.token !== mine || !media || media.state === "inactive") return;
        const endpoint = this.mode === "endpoint";
        const armed = this.endpointArmed;
        const speaking = this.sampleInput?.();
        const playing = this.interrupt;
        if (playing && speaking) {
          this.interrupt = null;
          playing();
          if (this.token !== mine) return;
        }
        // The recording limit counts from when the caller started, not from the silence before.
        if (speaking && !armed && restarted) startedAt = Date.now();
        const full =
          endpoint &&
          this.interrupt === null &&
          Date.now() - startedAt >= MAX_ENDPOINT_RECORDING_MS;
        if (full && !this.endpointArmed) {
          this.finish(this.snapshot.transcript, mine);
          return;
        }
        if (endpoint && !this.endpointArmed) {
          unheardFor += ENDPOINT_TICK_MS;
          // With a limit on the wait, the whole of it is kept, so no first word is cut.
          if (unheardFor >= UNHEARD_RESTART_MS && !this.unheardMs) {
            unheardFor = 0;
            restarted = true;
            // Someone who has moved back, or changed microphone, is heard again after a moment.
            if (near && this.nearLevel) this.nearLevel *= NEAR_LEVEL_FADE;
            turn.restart();
          }
          return;
        }
        if (!full) {
          if (speaking) {
            silentFor = 0;
            this.voiced += 1;
            this.early = null;
            sinceCaption += ENDPOINT_TICK_MS;
            if (this.partials === true && sinceCaption >= PARTIAL_EVERY_MS && !this.partialAbort) {
              sinceCaption = 0;
              if (captionMs < PARTIAL_BUDGET_MS) {
                const from = Date.now();
                void this.caption(request).then(() => {
                  captionMs = Date.now() - from;
                });
              }
            }
            return;
          }
          if (!endpoint || !this.endpointArmed) return;
          silentFor += ENDPOINT_TICK_MS;
          if (this.partials && silentFor >= EARLY_TRANSCRIBE_MS && !this.early) {
            this.partialAbort?.abort();
            const early = {
              voiced: this.voiced,
              text: this.transcribeSoFar(request),
              said: "",
              whole: false,
            };
            this.early = early;
            void early.text.then((text) => {
              if (!text) return;
              early.said = this.withPrefix(text);
              early.whole = Boolean(this.complete?.(early.said));
            });
          }
          const gap =
            quietFor(turn.endpointMs, this.early?.said ?? "") ??
            endOfTurnSilenceMs({
              text: this.snapshot.transcript,
              voicedMs: this.voiced * ENDPOINT_TICK_MS,
            });
          if (silentFor < gap && !this.early?.whole) return;
        }
        this.stopVad();
        try {
          media.stop();
        } catch {
          // already stopped
        }
      }, ENDPOINT_TICK_MS);
      return true;
    } catch {
      this.stopVad();
      return false;
    }
  }

  private stopVad() {
    clearInterval(this.vadTimer);
    this.vadTimer = undefined;
    this.sampleInput = undefined;
    const ctx = this.audioContext;
    this.audioContext = null;
    if (ctx) void ctx.close().catch(() => undefined);
  }

  /** Shows what has been said so far while the caller is still speaking. */
  private async caption(request: { mine: number; spaceId: string | null; autoLanguage: boolean }) {
    const text = await this.transcribeSoFar(request);
    // A later quiet gap has its own transcription under way; this one is behind it.
    if (!text || this.token !== request.mine || this.snapshot.status !== "listening") return;
    if (this.early) return;
    this.set({ status: "listening", transcript: this.withPrefix(text) });
  }

  /** The recording so far as text, or null: the finished recording reports any failure. */
  private async transcribeSoFar(request: {
    mine: number;
    spaceId: string | null;
    autoLanguage: boolean;
  }): Promise<string | null> {
    if (!this.chunks.length) return null;
    this.partialAbort?.abort();
    const abort = new AbortController();
    this.partialAbort = abort;
    const blob = new Blob(this.chunks, { type: this.chunks[0]?.type || "audio/webm" });
    try {
      const result = await this.requestTranscript(blob, request, abort);
      if (this.token !== request.mine || !result?.res.ok) return null;
      return result.body.text ?? "";
    } catch {
      return null;
    } finally {
      if (this.partialAbort === abort) this.partialAbort = null;
    }
  }

  private async requestTranscript(
    blob: Blob,
    {
      mine,
      spaceId,
      autoLanguage,
    }: { mine: number; spaceId: string | null; autoLanguage: boolean },
    abort: AbortController,
  ) {
    const callId = this.requestCallId;
    await ensureVoiceConsent(spaceId, undefined, abort.signal);
    if (this.token !== mine) return null;
    const timer = setTimeout(
      () => abort.abort(new Error(t`Transcription request timed out.`)),
      VOICE_RESPONSE_TIMEOUT_MS,
    );
    try {
      const audioBase64 = await blobToBase64(blob);
      if (this.token !== mine) return null;
      const res = await withAbort(
        fetch("/api/voice/transcribe", {
          method: "POST",
          headers: withSpaceHeaders({ "content-type": "application/json" }, spaceId),
          credentials: "include",
          body: JSON.stringify({
            audioBase64,
            mimeType: blob.type,
            language: autoLanguage ? undefined : transcriptionLanguage(),
            callId,
          }),
          signal: abort.signal,
        }),
        abort.signal,
      );
      if (this.token !== mine) {
        cancelResponseBody(res);
        return null;
      }
      return { res, body: await readTranscriptionBody(res, abort.signal) };
    } finally {
      clearTimeout(timer);
    }
  }

  private withPrefix(text: string): string {
    // The recorder captures fresh audio, so matching words are intentional repetitions.
    return this.prefix ? [this.prefix, normalizedTranscript(text)].filter(Boolean).join(" ") : text;
  }

  private async transcribeChunks(mine: number, spaceId: string | null, autoLanguage: boolean) {
    if (this.token !== mine) return;
    // Whisper-style models invent text for silence, so a recording that never rose above
    // the speech threshold is not sent. Require multiple running-context readings so
    // a quick release with only a final sample still gets transcribed.
    if (this.speechSamples >= 2 && !this.heardSpeech) {
      this.chunks = [];
      this.media = null;
      // `heardSpeech` is energy in this recording only. Deliver a Web Speech prefix
      // without asking a model to invent text for the silent fallback.
      if (this.prefix) {
        this.finish(this.prefix, mine);
        return;
      }
      this.set({
        ...(this.near
          ? unheard(this.peak < FLAT_LEVEL, this.microphone)
          : { ...IDLE, error: t`Didn't catch that.` }),
        retryable: true,
      });
      return;
    }
    const blob = new Blob(this.chunks, { type: this.chunks[0]?.type || "audio/webm" });
    this.chunks = [];
    if (!blob.size) {
      this.finish(this.prefix, mine);
      return;
    }
    this.set({ status: "transcribing", transcript: this.snapshot.transcript });
    const early = this.early && this.early.voiced === this.voiced ? this.early.text : null;
    this.early = null;
    const abort = new AbortController();
    this.transcribeAbort = abort;
    const timedOutMessage = t`Transcription request timed out.`;
    const couldNotTranscribe = t`Could not transcribe that recording.`;
    try {
      // Started in the quiet gap, so it is often done already.
      const ahead = early ? await early : null;
      if (this.token !== mine) return;
      if (ahead !== null) {
        this.transcription = "ok";
        this.finish(this.withPrefix(ahead), mine);
        return;
      }
      this.partialAbort?.abort();
      const result = await this.requestTranscript(blob, { mine, spaceId, autoLanguage }, abort);
      if (!result) return;
      const { res, body } = result;
      if (this.token !== mine) return;
      this.transcription = res.ok ? "ok" : "failed";
      if (!res.ok) {
        if (body.code === "AI_CONSENT_REQUIRED") invalidateVoiceConsent();
        const message = voiceAccountErrorText(body) ?? body.error ?? couldNotTranscribe;
        this.failListening(mine, message, { retryable: true });
        return;
      }
      this.finish(this.withPrefix(body.text ?? ""), mine);
    } catch (error) {
      // User cancel bumps token in stop() before aborting, so a matching token
      // means the deadline timer fired. Browsers may reject fetch as AbortError
      // instead of signal.reason; surface the timeout either way.
      if (this.token !== mine) return;
      this.transcription = abort.signal.aborted || isAbortError(error) ? "timed-out" : "failed";
      if (abort.signal.aborted || isAbortError(error)) {
        this.failListening(mine, timedOutMessage, { retryable: true });
        return;
      }
      this.failListening(mine, errorText(error, couldNotTranscribe), { retryable: true });
    } finally {
      if (this.transcribeAbort === abort) this.transcribeAbort = null;
    }
  }

  /** The microphone has given no sound at all since this turn began. */
  get silent(): boolean {
    return this.recording && this.peak < FLAT_LEVEL;
  }

  /** When a voice was last heard in the latest turn; 0 when none was. */
  get lastVoiceAt(): number {
    return this.voiceAt;
  }

  /** The talk key was only tapped: the turn now ends at a pause instead of at a release. */
  awaitPause(): void {
    if (this.mode !== "hold") return;
    this.mode = "endpoint";
    this.expectVoice();
  }

  private expectVoice(): void {
    clearTimeout(this.unheardTimer);
    if (!this.unheardMs || this.mode !== "endpoint") return;
    const mine = this.token;
    this.unheardTimer = setTimeout(() => {
      if (this.token !== mine || this.endpointArmed || this.snapshot.transcript) return;
      const state = unheard(this.peak < FLAT_LEVEL, this.microphone);
      // Logged by the state that follows, not as a plain stop.
      this.unlogged = false;
      this.stop();
      this.unlogged = this.near;
      this.set(state);
    }, this.unheardMs);
  }

  /** `lastWords` lets the on-device recognizer catch up before the turn is delivered. */
  submitHold({ lastWords = false } = {}) {
    if (this.media && this.media.state !== "inactive") {
      this.media.stop();
      return;
    }
    if (lastWords && this.recognition && this.mode === "hold") {
      const mine = this.token;
      // Its end delivers the turn; the timer is for one that never says it has ended.
      this.silenceTimer = setTimeout(
        () => this.finish(this.snapshot.transcript, mine),
        WEB_SPEECH_LAST_WORDS_MS,
      );
      this.recognition.stop();
      return;
    }
    this.finish(this.snapshot.transcript, this.token);
  }

  private failListening(
    mine: number,
    message: string,
    { showError = false, retryable = false } = {},
  ) {
    if (this.token !== mine) return;
    const prefix = normalizedTranscript(this.snapshot.transcript);
    if (prefix) {
      this.finish(prefix, mine, showError ? message : undefined);
      return;
    }
    this.set({ ...IDLE, error: message, ...(retryable ? { retryable } : {}) });
  }

  private finish(text: string, mine: number, error?: string) {
    if (this.token !== mine) return;
    const trimmed = text.trim();
    const onFinal = this.onFinal;
    const mode = this.mode;
    const reportEmpty = this.reportEmpty;
    this.stop("submit");
    if (error) this.set({ ...IDLE, error });
    if (trimmed) onFinal?.(trimmed);
    // An endpoint session ends with the attempt, words or not. Report the empty turn
    // too, so a caller holding the microphone open starts the next attempt; hold mode
    // watches for idle itself.
    else if (mode === "endpoint" || reportEmpty) onFinal?.("");
  }
}

export const dictation = new Dictation();
