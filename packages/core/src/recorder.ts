import type { Marker } from '@cuecast/protocol';
import { BOTTOM_LEFT, CameraComposite, isCameraSupported, type BubblePosition } from './camera';
import { baseMime, pickMime } from './mime';
import { DEFAULT_QUALITY, videoBitrate, videoConstraints, type VideoQuality } from './quality';

export type CaptureSource = 'tab' | 'window' | 'screen';
export type RecorderState = 'idle' | 'recording' | 'paused' | 'stopping';
export type SourceName = 'mic' | 'system' | 'camera';

/**
 * What can be switched during a recording: true is on, false is off, and null means this
 * recording can't have it (no sound was shared, or it started without the camera).
 */
export type Sources = Record<SourceName, boolean | null>;

export const NO_SOURCES: Sources = { mic: null, system: null, camera: null };

/** What is being recorded: its size, and whether it is a tab, a window or a screen. */
export interface Picture {
  width: number;
  height: number;
  surface: string | null;
}

export interface StartOptions {
  /** A hint for the browser picker. The user can still choose a different surface. */
  source?: CaptureSource;
  systemAudio?: boolean;
  mic?: boolean;
  /** Which microphone. The browser's default when not given or no longer there. */
  micDeviceId?: string;
  /** Draw the camera in a corner of the recording. Chrome and Edge only. */
  camera?: boolean;
  /**
   * Where the camera's circle starts. Bottom left unless given. A function is asked once the
   * first frame shows what is being recorded and how large it is.
   */
  cameraPosition?: BubblePosition | ((picture: Picture) => BubblePosition);
  quality?: VideoQuality;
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

/** One sound feeding the recording, which can be silenced without stopping it. */
interface AudioInput {
  on: boolean;
  set(on: boolean): void;
}

export interface RecorderEvents {
  onStateChange?: (state: RecorderState) => void;
  /** Fires with each timeslice of encoded data. Used for crash-safe chunk persistence. */
  onChunk?: (chunk: Blob, index: number) => void;
  /** Fires when recording ends for any reason, including the browser's "Stop sharing" bar. */
  onStop?: (result: RecordingResult) => void;
  onError?: (error: Error) => void;
  /** The microphone, shared sound or camera was switched. */
  onSourcesChange?: (sources: Sources) => void;
  /** `picture` is now known, or has a new size. */
  onPictureChange?: () => void;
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

const openCamera = () =>
  navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
  });

/** A sound recorded straight from its source: silenced by disabling its track. */
function rawInput(stream: MediaStream): AudioInput {
  const input: AudioInput = {
    on: true,
    set(on) {
      input.on = on;
      for (const t of stream.getAudioTracks()) t.enabled = on;
    },
  };
  return input;
}

/**
 * Chrome's share box. With sound wanted, its audio switch starts on, in every tab of the box that
 * can share sound; without, there is no switch. Browsers ignore the hints they don't know.
 */
export function shareBoxAudio(wanted: boolean): object {
  return wanted
    ? { audio: true, systemAudio: 'include', windowAudio: 'system', audioSelection: 'preferred' }
    : { audio: false, systemAudio: 'exclude', windowAudio: 'exclude' };
}

/** What the share box may show, whatever is wanted. Non-standard Chrome hints. */
const SHARE_BOX = { selfBrowserSurface: 'exclude', surfaceSwitching: 'include' };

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
  /** Where every sound is mixed into the recorded track. Null if audio can't be processed. */
  private mix: GainNode | null = null;
  private inputs: { mic: AudioInput | null; system: AudioInput | null } = {
    mic: null,
    system: null,
  };
  private composite: CameraComposite | null = null;
  private micDeviceId: string | undefined;
  private cameraBlocked = false;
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

  /** True when the current recording asked for the camera and couldn't use it. */
  get cameraWasBlocked(): boolean {
    return this.cameraBlocked;
  }

  get sources(): Sources {
    if (this._state === 'idle') return NO_SOURCES;
    const { mic, system } = this.inputs;
    return {
      // With a mixer, the microphone can join a recording that started without it.
      mic: mic ? mic.on : this.mix ? false : null,
      system: system ? system.on : null,
      camera: this.composite ? this.composite.cameraOn : null,
    };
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

  /** The picture as it is being recorded, camera included. Null when not recording. */
  get previewTrack(): MediaStreamTrack | null {
    return this.composite?.track ?? this.videoTrack;
  }

  /** The camera of the running recording, as it comes in. Null while it is off. */
  get cameraTrack(): MediaStreamTrack | null {
    return this._state === 'idle' ? null : (this.composite?.cameraTrack ?? null);
  }

  /**
   * The size of the recorded picture and what is being captured. Null when not recording, and
   * until the first frame says how large it really is.
   */
  get picture(): Picture | null {
    return this._state === 'idle' ? null : this.captured();
  }

  private captured(): Picture | null {
    const settings = this.videoTrack?.getSettings();
    // Chrome's settings can differ from the frames at first, so the frames are asked.
    const size = this.composite ? this.composite.size : settings;
    if (!size?.width || !size.height) return null;
    const { width, height } = size;
    return { width, height, surface: settings?.displaySurface ?? null };
  }

  /** Where the camera's circle is drawn. Null when not recording. */
  get cameraPosition(): BubblePosition | null {
    return this._state === 'idle' ? null : (this.composite?.position ?? null);
  }

  /** Draws what is being recorded, without the camera, `width` wide. False if it can't. */
  drawScreen(canvas: OffscreenCanvas, width: number): boolean {
    return this._state !== 'idle' && !!this.composite?.drawScreen(canvas, width);
  }

  /** Moves the camera's circle, in the recording from the next frame on. */
  setCameraPosition(position: BubblePosition): void {
    if (this.composite) this.composite.position = position;
  }

  /**
   * Prompts for a surface and starts recording.
   * Rejects with a DOMException named NotAllowedError / AbortError when the user cancels the picker.
   */
  async start(opts: StartOptions = {}): Promise<void> {
    if (this._state !== 'idle') throw new Error('Already recording');

    const quality = opts.quality ?? DEFAULT_QUALITY;
    const display =
      opts.stream ??
      (await navigator.mediaDevices.getDisplayMedia({
        video: {
          ...videoConstraints(quality),
          ...(opts.source ? { displaySurface: DISPLAY_SURFACE[opts.source] } : {}),
        },
        ...SHARE_BOX,
        ...shareBoxAudio(!!opts.systemAudio),
      }));
    this.streams.push(display);
    // A stream captured elsewhere hasn't had the quality applied yet.
    if (opts.stream) {
      await display
        .getVideoTracks()[0]
        ?.applyConstraints(videoConstraints(quality))
        .catch(() => {});
    }

    let mic: MediaStream | null = null;
    this.micBlocked = false;
    this.micDeviceId = opts.micDeviceId;
    if (opts.mic) {
      try {
        mic = await this.openMic();
      } catch {
        this.micBlocked = true;
      }
    }

    const video = display.getVideoTracks()[0];
    this.cameraBlocked = false;
    // Set up for every recording where it can be: the camera may be switched on later.
    let place = opts.cameraPosition;
    this.composite =
      video && isCameraSupported()
        ? new CameraComposite(video, quality.frameRate, () => {
            // Before the frame is drawn, so the circle is in its place from the first one.
            const picture = this.captured();
            if (typeof place === 'function' && picture) {
              this.setCameraPosition(place(picture));
              place = undefined;
            }
            this.events.onPictureChange?.();
          })
        : null;
    this.setCameraPosition(typeof place === 'object' ? place : BOTTOM_LEFT);
    if (opts.camera) {
      try {
        if (!this.composite) throw new Error('No camera support');
        this.composite.setCamera(await openCamera());
      } catch {
        this.cameraBlocked = true;
      }
    }

    const tracks: MediaStreamTrack[] = [
      ...(this.composite ? [this.composite.track] : display.getVideoTracks()),
      ...(await this.mixAudio(display, mic, !!opts.monitorAudio)),
    ];
    const mimeType = pickMime((t) => MediaRecorder.isTypeSupported(t));
    // A keyframe every second: MP4 fragments (and so the 1 s chunks saved for crash recovery,
    // progressive playback and seeking) only flush at keyframes, which static screens rarely make.
    // Non-standard Chrome option; other browsers ignore it.
    const options = {
      ...(mimeType
        ? { mimeType, videoBitsPerSecond: opts.videoBitsPerSecond ?? videoBitrate(quality) }
        : {}),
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

  /** Switches the microphone, the shared sound or the camera while recording. */
  async setSource(source: SourceName, on: boolean): Promise<void> {
    if (this._state !== 'recording' && this._state !== 'paused') return;
    if (source === 'camera') {
      const composite = this.composite;
      if (!composite || composite.cameraOn === on) return;
      const camera = on ? await openCamera() : null;
      // The recording may have ended while Chrome was opening the camera.
      if (this.composite !== composite) for (const t of camera?.getTracks() ?? []) t.stop();
      else composite.setCamera(camera);
    } else if (this.inputs[source]) {
      this.inputs[source].set(on);
    } else if (source === 'system') {
      if (!on) return;
      await this.addSharedSound();
    } else if (source === 'mic' && on && this.mix) {
      const mix = this.mix;
      const stream = await this.openMic();
      if (this.mix !== mix) for (const t of stream.getTracks()) t.stop();
      else this.inputs.mic = this.connect(stream, mix);
    }
    this.events.onSourcesChange?.(this.sources);
  }

  /**
   * Sound for a recording that started without it: Chrome's share box opens again, and only the
   * sound of what is picked joins the recording. The picture stays as it was. Throws when the box
   * is closed or its audio switch is off.
   */
  private async addSharedSound(): Promise<void> {
    const mix = this.mix;
    if (!mix) throw new Error('This recording can’t take more sound');
    // The box opens on what is being recorded: entire screen, window or tab.
    const surface = this.videoTrack?.getSettings().displaySurface;
    const share = await navigator.mediaDevices.getDisplayMedia({
      video: surface ? { displaySurface: surface } : true,
      ...SHARE_BOX,
      ...shareBoxAudio(true),
    });
    for (const t of share.getVideoTracks()) t.stop();
    const track = share.getAudioTracks()[0];
    // The recording may have ended while the box was open.
    if (!track || this.mix !== mix) {
      for (const t of share.getTracks()) t.stop();
      if (!track) throw new Error('No sound was shared');
      return;
    }
    this.streams.push(share);
    const input = this.connect(new MediaStream([track]), mix);
    this.inputs.system = input;
    // "Stop sharing" on this second share takes the sound away again.
    track.addEventListener('ended', () => {
      if (this.inputs.system !== input) return;
      this.inputs.system = null;
      this.events.onSourcesChange?.(this.sources);
    });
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

  private async openMic(): Promise<MediaStream> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        // `ideal`: an unplugged microphone falls back to the default one.
        ...(this.micDeviceId ? { deviceId: { ideal: this.micDeviceId } } : {}),
      },
    });
    this.streams.push(stream);
    return stream;
  }

  /**
   * MediaRecorder records one audio track, so shared sound and microphone are mixed into it. The
   * mixer is there even for silence, so the microphone can be switched on later.
   */
  private async mixAudio(
    display: MediaStream,
    mic: MediaStream | null,
    monitor: boolean,
  ): Promise<MediaStreamTrack[]> {
    const shared = display.getAudioTracks().length > 0 ? display : null;
    const sources = [shared, mic].filter((s): s is MediaStream => !!s);
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioContext();
      // A page nobody has clicked (an agent started this) may not be allowed to process audio.
      await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 500))]);
    } catch {
      // No audio processing at all.
    }
    this.audioCtx = ctx;
    // Without it, a single sound is still recorded as it is.
    if (!ctx || (ctx.state !== 'running' && sources.length < 2 && !monitor)) {
      const only = sources[0];
      if (!only) return [];
      this.inputs[only === shared ? 'system' : 'mic'] = rawInput(only);
      return only.getAudioTracks();
    }
    const mix = ctx.createGain();
    const out = ctx.createMediaStreamDestination();
    mix.connect(out);
    this.mix = mix;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    mix.connect(analyser);
    this.meter = { analyser, samples: new Float32Array(analyser.fftSize) };
    if (shared) this.inputs.system = this.connect(shared, mix);
    if (mic) this.inputs.mic = this.connect(mic, mix);
    // Chrome mutes a tab while tabCapture records it; play its audio back so the user still hears it.
    if (monitor && shared) ctx.createMediaStreamSource(shared).connect(ctx.destination);
    return out.stream.getAudioTracks();
  }

  private connect(stream: MediaStream, mix: GainNode): AudioInput {
    const ctx = mix.context as AudioContext;
    const gain = ctx.createGain();
    ctx.createMediaStreamSource(stream).connect(gain).connect(mix);
    const input: AudioInput = {
      on: true,
      set(on) {
        input.on = on;
        gain.gain.value = on ? 1 : 0;
      },
    };
    return input;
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
    this.composite?.close();
    this.composite = null;
    for (const s of this.streams) for (const t of s.getTracks()) t.stop();
    void this.audioCtx?.close();
    this.mix = null;
    this.inputs = { mic: null, system: null };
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
