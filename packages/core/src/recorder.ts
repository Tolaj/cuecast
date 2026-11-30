import type { Marker } from '@cuecast/protocol';
import { baseMime, pickMime } from './mime';

export type CaptureSource = 'tab' | 'window' | 'screen';
export type RecorderState = 'idle' | 'recording' | 'paused' | 'stopping';

export interface StartOptions {
  /** A hint for the browser picker. The user can still choose a different surface. */
  source?: CaptureSource;
  systemAudio?: boolean;
  mic?: boolean;
  videoBitsPerSecond?: number;
  /**
   * A stream the caller already captured (the extension's tabCapture). Skips the picker.
   * The recorder takes ownership and stops its tracks when recording ends.
   */
  stream?: MediaStream;
  /** Play captured tab audio back to the user (tabCapture mutes the tab). */
  monitorAudio?: boolean;
}

export interface RecordingResult {
  blob: Blob;
  mime: string;
  /** Full type with codecs, for progressive playback (MSE). */
  codecMime: string;
  durationMs: number;
  markers: Marker[];
  /** True when the mic was requested but the user blocked it. */
  micBlocked: boolean;
}

export interface RecorderEvents {
  onStateChange?: (state: RecorderState) => void;
  /** Fires with each timeslice of encoded data. Used for crash-safe chunk persistence. */
  onChunk?: (chunk: Blob, index: number) => void;
  /** Fires when recording ends for any reason, including the browser's "Stop sharing" bar. */
  onStop?: (result: RecordingResult) => void;
  onError?: (error: Error) => void;
}

/**
 * The loudness of a slice of audio as 0 to 1, on a decibel scale like a volume meter's: -60 dB
 * and below is silence, -10 dB and above is full.
 */
export function soundLevel(samples: Float32Array): number {
  let sum = 0;
  for (const s of samples) sum += s * s;
  const rms = Math.sqrt(sum / (samples.length || 1));
  if (!rms) return 0;
  return Math.min(1, Math.max(0, (20 * Math.log10(rms) + 60) / 50));
}

const DISPLAY_SURFACE: Record<CaptureSource, string> = {
  tab: 'browser',
  window: 'window',
  screen: 'monitor',
};

/** Wraps getDisplayMedia + MediaRecorder with pause-aware timing and markers. */
export class ScreenRecorder {
  private recorder: MediaRecorder | null = null;
  private streams: MediaStream[] = [];
  private audioCtx: AudioContext | null = null;
  private meter: { analyser: AnalyserNode; samples: Float32Array<ArrayBuffer> } | null = null;
  private chunks: Blob[] = [];
  private markers: Marker[] = [];
  private elapsedBeforePause = 0;
  private resumedAt = 0;
  private micBlocked = false;
  private stopPromise: Promise<RecordingResult> | null = null;
  private resolveStop: ((r: RecordingResult) => void) | null = null;
  private _state: RecorderState = 'idle';

  constructor(private readonly events: RecorderEvents = {}) {}

  static isSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      !!navigator.mediaDevices?.getDisplayMedia &&
      typeof MediaRecorder !== 'undefined'
    );
  }

  get state(): RecorderState {
    return this._state;
  }

  get elapsedMs(): number {
    const running = this._state === 'recording' ? performance.now() - this.resumedAt : 0;
    return this.elapsedBeforePause + running;
  }

  get currentMarkers(): readonly Marker[] {
    return this.markers;
  }

  /** True when the current recording asked for the mic and the user blocked it. */
  get micWasBlocked(): boolean {
    return this.micBlocked;
  }

  /** The container and codecs MediaRecorder actually chose. Empty until recording starts. */
  get mimeType(): string {
    return this.recorder?.mimeType ?? '';
  }

  /** How loud the sound being recorded is right now, 0 to 1. Null when none is being recorded. */
  level(): number | null {
    const m = this.meter;
    if (!m || this._state !== 'recording') return null;
    m.analyser.getFloatTimeDomainData(m.samples);
    return soundLevel(m.samples);
  }

  /** The live capture track, for screenshots. Null when not recording. */
  get videoTrack(): MediaStreamTrack | null {
    return this.streams[0]?.getVideoTracks()[0] ?? null;
  }

  /**
   * Prompts for a surface and starts recording.
   * Rejects with a DOMException named NotAllowedError / AbortError when the user cancels the picker.
   */
  async start(opts: StartOptions = {}): Promise<void> {
    if (this._state !== 'idle') throw new Error('Already recording');

    const display =
      opts.stream ??
      (await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 30 },
          ...(opts.source ? { displaySurface: DISPLAY_SURFACE[opts.source] } : {}),
        },
        audio: !!opts.systemAudio,
        // Non-standard Chrome hints. Unknown keys are ignored by other browsers.
        ...({
          selfBrowserSurface: 'exclude',
          surfaceSwitching: 'include',
          systemAudio: opts.systemAudio ? 'include' : 'exclude',
        } as object),
      }));
    this.streams.push(display);

    let mic: MediaStream | null = null;
    this.micBlocked = false;
    if (opts.mic) {
      try {
        mic = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
        });
        this.streams.push(mic);
      } catch {
        this.micBlocked = true;
      }
    }

    const tracks: MediaStreamTrack[] = [
      ...display.getVideoTracks(),
      ...this.mixAudio(display, mic, !!opts.monitorAudio),
    ];
    const mimeType = pickMime((t) => MediaRecorder.isTypeSupported(t));
    // A keyframe every second: MP4 fragments (and so the 1 s chunks saved for crash recovery,
    // progressive playback and seeking) only flush at keyframes, which static screens rarely make.
    // Non-standard Chrome option; other browsers ignore it.
    const options = {
      ...(mimeType ? { mimeType, videoBitsPerSecond: opts.videoBitsPerSecond ?? 5_000_000 } : {}),
      videoKeyFrameIntervalDuration: 1000,
    } as MediaRecorderOptions;
    const recorder = new MediaRecorder(new MediaStream(tracks), options);
    this.recorder = recorder;
    this.chunks = [];
    this.markers = [];
    this.elapsedBeforePause = 0;

    let index = 0;
    recorder.ondataavailable = (e) => {
      if (!e.data.size) return;
      this.chunks.push(e.data);
      this.events.onChunk?.(e.data, index++);
    };
    recorder.onstop = () => this.finish(mimeType);
    recorder.onerror = (e) =>
      this.events.onError?.(new Error(String((e as ErrorEvent).message ?? 'Recorder error')));

    // The browser's own "Stop sharing" bar ends the video track.
    display.getVideoTracks()[0]?.addEventListener('ended', () => void this.stop());

    this.stopPromise = new Promise((resolve) => (this.resolveStop = resolve));
    // 1 s timeslices keep memory bounded and let callers persist chunks as they arrive.
    recorder.start(1000);
    this.resumedAt = performance.now();
    this.setState('recording');
  }

  pause(): void {
    if (this._state !== 'recording' || !this.recorder) return;
    this.elapsedBeforePause += performance.now() - this.resumedAt;
    this.recorder.pause();
    this.setState('paused');
  }

  resume(): void {
    if (this._state !== 'paused' || !this.recorder) return;
    this.resumedAt = performance.now();
    this.recorder.resume();
    this.setState('recording');
  }

  addMarker(label: string): Marker {
    if (this._state !== 'recording' && this._state !== 'paused') throw new Error('Not recording');
    const marker = {
      atMs: Math.round(this.elapsedMs),
      label: label.trim().slice(0, 200) || 'Marker',
    };
    this.markers.push(marker);
    return marker;
  }

  /** Stops recording and resolves with the finished file. Safe to call more than once. */
  stop(): Promise<RecordingResult> {
    if (!this.recorder || !this.stopPromise) return Promise.reject(new Error('Not recording'));
    if (this._state === 'recording' || this._state === 'paused') {
      if (this._state === 'recording')
        this.elapsedBeforePause += performance.now() - this.resumedAt;
      this.setState('stopping');
      if (this.recorder.state !== 'inactive') this.recorder.stop();
    }
    return this.stopPromise;
  }

  private mixAudio(
    display: MediaStream,
    mic: MediaStream | null,
    monitor: boolean,
  ): MediaStreamTrack[] {
    const sources = [display, mic].filter(
      (s): s is MediaStream => !!s && s.getAudioTracks().length > 0,
    );
    if (sources.length === 0) return [];
    if (sources.length === 1 && !monitor) {
      this.listenTo(sources);
      return sources[0]!.getAudioTracks();
    }
    // MediaRecorder records only one audio track, so tab/system audio and mic are mixed into one.
    const ctx = new AudioContext();
    this.audioCtx = ctx;
    const dest = ctx.createMediaStreamDestination();
    for (const s of sources) ctx.createMediaStreamSource(s).connect(dest);
    this.listenTo(sources);
    // Chrome mutes a tab while tabCapture records it; play its audio back so the user still hears it.
    if (monitor && display.getAudioTracks().length) {
      ctx.createMediaStreamSource(display).connect(ctx.destination);
    }
    return dest.stream.getAudioTracks();
  }

  /** Feeds the level meter. It only listens: the recording doesn't depend on it. */
  private listenTo(sources: MediaStream[]): void {
    try {
      const ctx = (this.audioCtx ??= new AudioContext());
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      for (const s of sources) ctx.createMediaStreamSource(s).connect(analyser);
      void ctx.resume().catch(() => {});
      this.meter = { analyser, samples: new Float32Array(analyser.fftSize) };
    } catch {
      this.meter = null;
    }
  }

  private finish(requestedMime: string): void {
    const durationMs = Math.round(this.elapsedBeforePause);
    const codecMime = this.recorder?.mimeType || requestedMime;
    const mime = baseMime(codecMime);
    const result: RecordingResult = {
      blob: new Blob(this.chunks, { type: mime }),
      mime,
      codecMime,
      durationMs,
      markers: [...this.markers],
      micBlocked: this.micBlocked,
    };
    for (const s of this.streams) for (const t of s.getTracks()) t.stop();
    void this.audioCtx?.close();
    this.streams = [];
    this.audioCtx = null;
    this.meter = null;
    this.recorder = null;
    this.chunks = [];
    this.setState('idle');
    this.resolveStop?.(result);
    this.resolveStop = null;
    this.stopPromise = null;
    this.events.onStop?.(result);
  }

  private setState(state: RecorderState): void {
    this._state = state;
    this.events.onStateChange?.(state);
  }
}
