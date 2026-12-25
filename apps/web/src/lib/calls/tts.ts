import type { SettingsScope } from "@lares/contracts";
import type { SpeechFeed } from "@lares/core";
import {
  createSpeechFeed,
  openSooner,
  readVoiceAudio,
  readVoiceError,
  requestDeadline,
  VOICE_RESPONSE_TIMEOUT_MS,
  withAbort,
} from "@lares/core";
import { t } from "@lingui/core/macro";
import { rpc, selectedSpaceId, withSpaceHeaders } from "../query/rpc.js";
import { errorText, voiceAccountErrorText } from "../query/user-error.js";
import { deviceVoiceReady, sayWithDevice } from "./device-voice.js";
import { speechRate } from "./speech-rate-preference.js";
import { ensureVoiceConsent, invalidateVoiceConsent } from "./voice-consent.js";

export type SpeechStatus = "idle" | "preparing" | "speaking";

export interface SpeechSnapshot {
  status: SpeechStatus;
  botId?: string;
  messageId?: string;
  caption?: string;
  /** The computer's own voice is speaking, which echo cancellation does not know about. */
  device?: true;
  error?: string;
}

interface SpeakOptions {
  /** Identifies the voice a prepared sample was rendered with. */
  sampleKey?: string;
  callId?: string;
  spaceId?: string | null;
  /** Which copy of the voice settings to use; omitted means whichever applies in the space. */
  scope?: SettingsScope;
  voiceId?: string;
  botId?: string;
  messageId?: string;
}

/** How long a call waits in silence for the connected voice before the computer's own speaks. */
export const CALL_VOICE_WAIT_MS = 5_000;
/** A clip the computer's own voice says instead of the connected one. */
const DEVICE_CLIP = "device";

const IDLE: SpeechSnapshot = { status: "idle" };

/** The failure when no voice is connected; callers can offer Voice settings for it. */
export function voiceNotReadyText(): string {
  return t`Add a voice provider key and pick a voice in Voice settings.`;
}
const SILENT_CLIP =
  "data:audio/wav;base64,UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

type PlaybackEnd = "ended" | "stopped" | "blocked" | "failed";

/** A clip the browser would not play: autoplay blocked, or audio it cannot decode. */
class PlaybackError extends Error {
  constructor(readonly blocked: boolean) {
    super(t`Could not play that clip.`);
  }
}

export class Speaker {
  private snapshot: SpeechSnapshot = IDLE;
  private watchers = new Set<(s: SpeechSnapshot) => void>();
  private audio: HTMLAudioElement | null = null;
  private objectUrl: string | null = null;
  private settlePlayback: ((end: PlaybackEnd) => void) | null = null;
  private served: string | null = null;
  private feed: SpeechFeed | null = null;
  /** Texts the current feed has not finished saying. */
  private queued = 0;
  /** The message the speech under way reads, for the thread to show and stop it. */
  private messageId: string | undefined;
  /** A call whose connected voice failed, or was too slow twice: one voice says the rest of it. */
  private deviceCallId: string | undefined;
  /** The call whose connected voice was too slow once. */
  private slowCallId: string | undefined;
  /** The voice sample settings may play next, rendered before it is asked for. */
  private sample: { key: string; clip: Promise<Blob> } | null = null;
  /** Short lines a call says again and again, rendered before the first is needed. */
  private lines = new Map<string, Promise<Blob>>();

  subscribe(fn: (s: SpeechSnapshot) => void): () => void {
    this.watchers.add(fn);
    fn(this.snapshot);
    return () => {
      this.watchers.delete(fn);
    };
  }

  get state(): SpeechSnapshot {
    return this.snapshot;
  }

  /** The voice the server used for the latest request, set only when it was not the one asked for. */
  get substitutedVoice(): string | null {
    return this.served;
  }

  private set(next: SpeechSnapshot) {
    this.snapshot = next;
    for (const watcher of [...this.watchers]) watcher(next);
  }

  isSpeaking(messageId?: string): boolean {
    if (this.snapshot.status === "idle") return false;
    return messageId ? this.snapshot.messageId === messageId : true;
  }

  stop() {
    this.feed?.stop();
    this.feed = null;
    this.queued = 0;
    if (this.settlePlayback) this.settlePlayback("stopped");
    else this.teardownAudio();
    if (this.snapshot.status !== "idle" || this.snapshot.error) this.set(IDLE);
  }

  unlock() {
    deviceVoiceReady();
    if (this.settlePlayback) return;
    const audio = this.element();
    audio.src = SILENT_CLIP;
    void audio.play().catch(() => undefined);
  }

  private element(): HTMLAudioElement {
    if (!this.audio) {
      this.audio = new Audio();
      // A speed picked while a clip plays applies to that clip at once.
      speechRate.subscribe(() => this.applySpeechRate());
    }
    return this.audio;
  }

  private applySpeechRate() {
    if (!this.audio) return;
    const rate = speechRate.get();
    // Loading a new source resets the rate to the default one, so set both.
    this.audio.defaultPlaybackRate = rate;
    this.audio.playbackRate = rate;
  }

  private teardownAudio() {
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute("src");
      this.audio.load();
    }
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
  }

  /** Resolves with this request's failure text; stopping or superseding it resolves with none. */
  speak(text: string, opts: SpeakOptions = {}): Promise<string | undefined> {
    this.stop();
    this.served = null;
    return this.queue(text, opts);
  }

  /**
   * Says `text` once everything already queued has been said, as a call does with a reply it
   * speaks while the bot still writes it. Settles like `speak`. Options apply when nothing is
   * queued or still playing; later text joins the speech already under way.
   */
  async queue(text: string, opts: SpeakOptions = {}): Promise<string | undefined> {
    // Speech that already played to the end does not carry its options, such as the message
    // it read, over to this text.
    if (!this.feed || this.feed.stopped || this.queued === 0) {
      this.feed?.stop();
      this.feed = this.newFeed(opts);
      this.messageId = opts.messageId;
    }
    const feed = this.feed;
    if (this.snapshot.status === "idle") {
      this.set({ status: "preparing", botId: opts.botId, messageId: this.messageId });
    }
    this.queued += 1;
    try {
      await feed.push(text);
    } catch (error) {
      if (this.feed !== feed) return undefined;
      this.feed = null;
      this.queued = 0;
      const failure = error instanceof PlaybackError ? error.message : errorText(error);
      this.set({ ...IDLE, error: failure });
      // A blocked autoplay shows in the speech state; a toast for it would only repeat it.
      return error instanceof PlaybackError && error.blocked ? undefined : failure;
    }
    // Stopped, or replaced by newer speech, which owns the state now.
    if (this.feed !== feed) return undefined;
    this.queued -= 1;
    if (this.queued === 0) this.set(IDLE);
    return undefined;
  }

  /** The speech under way now reads this message, such as a reply said before it landed. */
  relabel(messageId: string) {
    if (!this.feed) return;
    this.messageId = messageId;
    if (this.snapshot.status !== "idle") this.set({ ...this.snapshot, messageId });
  }

  private newFeed(opts: SpeakOptions): SpeechFeed {
    const spaceId = opts.spaceId ?? selectedSpaceId();
    return createSpeechFeed<Blob | typeof DEVICE_CLIP>({
      prepare: (text, signal) => withAbort(this.prepare(text, opts, signal, spaceId), signal),
      render: (utterance, signal) =>
        opts.callId
          ? this.renderForCall(utterance, { ...opts, callId: opts.callId }, signal, spaceId)
          : this.renderSample(utterance, opts, signal, spaceId),
      play: async (clip, utterance, signal) => {
        const device = clip === DEVICE_CLIP;
        this.set({
          status: "speaking",
          botId: opts.botId,
          messageId: this.messageId,
          caption: utterance,
          ...(device ? { device } : {}),
        });
        if (device) {
          await sayWithDevice(utterance, speechRate.get(), signal).catch(() => {
            throw new PlaybackError(false);
          });
          return;
        }
        const end = await this.play(clip, signal);
        if (end === "failed" || end === "blocked") throw new PlaybackError(end === "blocked");
      },
    });
  }

  private async prepare(
    text: string,
    opts: SpeakOptions,
    signal: AbortSignal,
    spaceId: string | null,
  ): Promise<string[]> {
    await ensureVoiceConsent(spaceId, opts.scope, signal);
    signal.throwIfAborted();
    const body = await rpc.voice.prepare(
      { text, voiceId: opts.voiceId, botId: opts.botId, scope: opts.scope },
      { signal, context: { spaceId } },
    );
    if (!body.ready) {
      throw new Error(voiceNotReadyText());
    }
    const utterances = body.utterances ?? [];
    // Nothing is playing yet, so the caller hears silence until the first clip is ready.
    return opts.callId && this.snapshot.status === "preparing"
      ? openSooner(utterances)
      : utterances;
  }

  /** Renders a sample of the chosen voice ahead of time, so playing it starts at once. */
  prepareSample(text: string, opts: SpeakOptions & { sampleKey: string }): void {
    const key = `${opts.sampleKey}:${text}`;
    if (this.sample?.key === key) return;
    const spaceId = opts.spaceId ?? selectedSpaceId();
    const clip = this.render(text, opts, new AbortController().signal, spaceId);
    this.sample = { key, clip };
    clip.catch(() => {
      if (this.sample?.clip === clip) this.sample = null;
    });
  }

  /** Renders a call's stock lines ahead of time, so each starts the moment it is wanted. */
  prepareLines(texts: readonly string[], callId: string): void {
    this.lines.clear();
    const spaceId = selectedSpaceId();
    for (const text of texts) {
      const clip = this.render(text, { callId }, new AbortController().signal, spaceId);
      this.lines.set(text, clip);
      clip.catch(() => {
        if (this.lines.get(text) === clip) this.lines.delete(text);
      });
    }
  }

  private async renderSample(
    text: string,
    opts: SpeakOptions,
    signal: AbortSignal,
    spaceId: string | null,
  ): Promise<Blob> {
    if (opts.sampleKey && this.sample?.key === `${opts.sampleKey}:${text}`)
      return withAbort(this.sample.clip, signal);
    return this.render(text, opts, signal, spaceId);
  }

  /** A call is never left silent: the computer speaks when the connected voice cannot in time. */
  private async renderForCall(
    text: string,
    opts: SpeakOptions & { callId: string },
    signal: AbortSignal,
    spaceId: string | null,
  ): Promise<Blob | typeof DEVICE_CLIP> {
    if (this.deviceCallId === opts.callId) return DEVICE_CLIP;
    const attempt = new AbortController();
    const slowBefore = this.slowCallId === opts.callId;
    let late: ReturnType<typeof setTimeout>;
    const giveUp = () => {
      // The caller is hearing something, so this clip still has time.
      if (this.snapshot.status === "speaking") late = setTimeout(giveUp, 1_000);
      else if (deviceVoiceReady()) attempt.abort();
    };
    late = setTimeout(giveUp, CALL_VOICE_WAIT_MS);
    try {
      const both = AbortSignal.any([signal, attempt.signal]);
      const ready = this.lines.get(text);
      return await (ready ? withAbort(ready, both) : this.render(text, opts, both, spaceId));
    } catch (error) {
      if (signal.aborted || !deviceVoiceReady()) throw error;
      // One slow clip may be the voice still loading; it gets a second chance.
      if (!attempt.signal.aborted || slowBefore) this.deviceCallId = opts.callId;
      this.slowCallId = opts.callId;
      return DEVICE_CLIP;
    } finally {
      clearTimeout(late);
    }
  }

  private async render(
    text: string,
    opts: SpeakOptions,
    signal: AbortSignal,
    spaceId: string | null,
  ): Promise<Blob> {
    const deadline = requestDeadline(
      VOICE_RESPONSE_TIMEOUT_MS,
      t`Voice request timed out.`,
      signal,
    );
    try {
      const res = await withAbort(
        fetch("/api/voice/speak", {
          method: "POST",
          headers: withSpaceHeaders({ "content-type": "application/json" }, spaceId),
          credentials: "include",
          body: JSON.stringify({
            text,
            voiceId: opts.voiceId,
            botId: opts.botId,
            scope: opts.scope,
            callId: opts.callId,
          }),
          signal: deadline.signal,
        }),
        deadline.signal,
      );
      if (!res.ok) {
        const body = await readVoiceError(res, deadline.signal);
        if (body.code === "AI_CONSENT_REQUIRED") invalidateVoiceConsent();
        throw new Error(voiceAccountErrorText(body) ?? body.error ?? "");
      }
      // A superseded request must not overwrite the voice of the one that replaced it.
      const served = res.headers.get("x-voice-id");
      if (served && served !== opts.voiceId && !signal.aborted) this.served = served;
      const bytes = await readVoiceAudio(res, deadline.signal);
      return new Blob([new Uint8Array(bytes)], {
        type: res.headers.get("content-type") ?? "audio/mpeg",
      });
    } finally {
      deadline.dispose();
    }
  }

  private play(blob: Blob, signal: AbortSignal): Promise<PlaybackEnd> {
    return new Promise((resolve) => {
      if (signal.aborted) return resolve("stopped");
      this.teardownAudio();
      const url = URL.createObjectURL(blob);
      const audio = this.element();
      audio.src = url;
      this.applySpeechRate();
      this.objectUrl = url;
      let settled = false;
      const done = (end: PlaybackEnd) => {
        if (settled) return;
        settled = true;
        audio.onended = null;
        audio.onerror = null;
        signal.removeEventListener("abort", stopped);
        if (this.settlePlayback === done) this.settlePlayback = null;
        this.teardownAudio();
        resolve(end);
      };
      const stopped = () => done("stopped");
      signal.addEventListener("abort", stopped);
      this.settlePlayback = done;
      audio.onended = () => done("ended");
      audio.onerror = () => done("failed");
      audio
        .play()
        .catch((error: unknown) =>
          done(
            (error as { name?: unknown } | null)?.name === "NotAllowedError" ? "blocked" : "failed",
          ),
        );
    });
  }
}

export const speaker = new Speaker();
