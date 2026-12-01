import {
  NO_SOURCES,
  RecordingStore,
  ScreenRecorder,
  baseMime,
  captureFrame,
  defaultRecordingName,
  makeThumbnail,
  placeCircle,
  type BubblePosition,
  type CaptureSource,
  type PageSpot,
  type RecordingResult,
  type SourceName,
  type Sources,
  type StoredRecording,
  type VideoQuality,
} from '@cuecast/core';
import type { Marker } from '@cuecast/protocol';
import { readPrefs, writePrefs } from './prefs';

/**
 * The extension's recorder. Recordings live in the extension's own IndexedDB (separate from the
 * web app's). Chunks are written as they arrive so a crash can be recovered from the library page.
 */

export const store = new RecordingStore('cuecast');

export class RecordingError extends Error {
  constructor(
    readonly code: 'already-recording' | 'not-recording' | 'picker-cancelled' | 'internal',
    message: string,
  ) {
    super(message);
  }
}

export interface RecordingStatus {
  state: 'idle' | 'starting' | 'recording' | 'paused' | 'stopping';
  elapsedMs: number;
  markers: Marker[];
  agent: string | null;
  sources: Sources;
  picture: ScreenRecorder['picture'];
  /** Where the running recording draws the camera. Null when not recording. */
  cameraPosition: BubblePosition | null;
}

let status: RecordingStatus = {
  state: 'idle',
  elapsedMs: 0,
  markers: [],
  agent: null,
  sources: NO_SOURCES,
  picture: null,
  cameraPosition: null,
};
let onChange: (s: RecordingStatus) => void = () => {};
let recorder: ScreenRecorder | null = null;
let ticker: ReturnType<typeof setInterval> | null = null;
let meter: ReturnType<typeof setInterval> | null = null;
let onLevel: (level: number) => void = () => {};
let onCamera: (track: MediaStreamTrack | null) => void = () => {};
/** How often the sound indicator in the floating controls moves. */
const LEVEL_EVERY_MS = 100;
let pendingTitle: string | undefined;
const stopWaiters: ((r: StoredRecording | null) => void)[] = [];
/** Set while the person throws the current recording away: stopping then saves nothing. */
let discarding = false;
let crash: { id: string; chain: Promise<void>; release: () => void } | null = null;

export function onRecordingChange(fn: (s: RecordingStatus) => void): void {
  onChange = fn;
}

export function onRecordingLevel(fn: (level: number) => void): void {
  onLevel = fn;
}

/** Told the camera of the running recording whenever it changes: null while it is off. */
export function onRecordingCamera(fn: (track: MediaStreamTrack | null) => void): void {
  onCamera = fn;
}

export const getRecordingStatus = (): RecordingStatus => ({
  ...status,
  elapsedMs: recorder?.elapsedMs ?? status.elapsedMs,
  picture: recorder?.picture ?? null,
  cameraPosition: recorder?.cameraPosition ?? null,
});

function set(patch: Partial<RecordingStatus>): void {
  status = { ...status, ...patch };
  onChange(getRecordingStatus());
}

async function persist(
  result: RecordingResult,
  title: string | undefined,
): Promise<StoredRecording | null> {
  if (!result.blob.size) return null;
  const createdAt = Date.now();
  const rec: StoredRecording = {
    id: crypto.randomUUID(),
    name: title?.trim() || defaultRecordingName(createdAt),
    createdAt,
    durationMs: result.durationMs,
    mime: result.mime,
    codecMime: result.codecMime,
    size: result.blob.size,
    markers: result.markers,
    blob: result.blob,
    thumb: await makeThumbnail(result.blob).catch(() => null),
  };
  await store.save(rec);
  return rec;
}

function getRecorder(): ScreenRecorder {
  recorder ??= new ScreenRecorder({
    onStateChange: (state) => {
      // Together: "recording" with the sources not yet known would read as "no sound".
      set({ state, sources: recorder?.sources ?? NO_SOURCES });
      onCamera(recorder?.cameraTrack ?? null);
      if (ticker) clearInterval(ticker);
      ticker = null;
      if (state === 'recording') ticker = setInterval(() => set({}), 1000);
      if (meter) clearInterval(meter);
      meter = null;
      if (state === 'recording') {
        meter = setInterval(() => {
          const level = recorder?.level() ?? null;
          if (level !== null) onLevel(level);
        }, LEVEL_EVERY_MS);
      }
    },
    onSourcesChange: (sources) => {
      set({ sources });
      onCamera(recorder?.cameraTrack ?? null);
    },
    // Where the camera's circle lies depends on the picture's size: say it at once.
    onPictureChange: () => set({}),
    onChunk: (chunk, index) => {
      const c = crash;
      const r = recorder;
      if (!c || !r) return;
      const progress = { elapsedMs: Math.round(r.elapsedMs), markers: [...r.currentMarkers] };
      c.chain = c.chain
        .then(() => store.putPendingChunk(c.id, index, chunk, progress))
        .catch(() => {});
    },
    onStop: (result) => {
      const title = pendingTitle;
      pendingTitle = undefined;
      const c = crash;
      crash = null;
      set({ markers: [], elapsedMs: 0, agent: null, sources: NO_SOURCES });
      if (discarding) {
        discarding = false;
        // Drop the crash copy too, so it isn't offered for recovery later.
        if (c) void c.chain.then(() => store.deletePending(c.id)).catch(() => {});
        for (const w of stopWaiters.splice(0)) w(null);
        return;
      }
      void persist(result, title)
        .catch(() => null)
        .then(async (rec) => {
          if (c)
            await c.chain.then(() => (rec ? store.deletePending(c.id) : undefined)).catch(() => {});
          for (const w of stopWaiters.splice(0)) w(rec);
        });
    },
  });
  return recorder;
}

/**
 * Opens a stream id from the service worker: tabCapture (`tab`) or Chrome's desktop picker
 * (`desktop`). Without an id, the recorder falls back to getDisplayMedia.
 */
async function captureStream(
  streamId: string | undefined,
  kind: 'tab' | 'desktop' | undefined,
  audio: boolean,
) {
  if (!streamId) return undefined;
  const mandatory = { chromeMediaSource: kind ?? 'tab', chromeMediaSourceId: streamId };
  return navigator.mediaDevices.getUserMedia({
    video: { mandatory } as MediaTrackConstraints,
    audio: audio ? ({ mandatory } as MediaTrackConstraints) : false,
  });
}

export async function startRecording(opts: {
  source?: CaptureSource | undefined;
  streamId?: string | undefined;
  streamKind?: 'tab' | 'desktop' | undefined;
  canRequestAudio?: boolean | undefined;
  audio: boolean;
  mic: boolean;
  micDeviceId?: string | undefined;
  camera?: boolean | undefined;
  /** Where the toolbar showed the camera: the video's circle starts just there. */
  spot?: PageSpot | undefined;
  zoom?: number | undefined;
  quality?: VideoQuality | undefined;
  title?: string | undefined;
  agent?: string | undefined;
}): Promise<void> {
  const r = getRecorder();
  if (r.state !== 'idle') throw new RecordingError('already-recording', 'Already recording');
  set({ state: 'starting' });
  try {
    // Desktop streams only carry audio if the user ticked "Share audio" in the picker.
    const wantAudio = opts.audio && (opts.streamKind !== 'desktop' || !!opts.canRequestAudio);
    const stream = await captureStream(opts.streamId, opts.streamKind, wantAudio);
    const prefs = readPrefs();
    const micDeviceId = opts.micDeviceId ?? prefs.micDeviceId;
    await r.start({
      ...(micDeviceId ? { micDeviceId } : {}),
      camera: !!opts.camera,
      cameraPosition: opts.spot
        ? (picture) => placeCircle(picture, opts.spot!, opts.zoom)
        : prefs.cameraPosition,
      quality: opts.quality ?? { resolution: prefs.resolution, frameRate: prefs.frameRate },
      ...(opts.source ? { source: opts.source } : {}),
      systemAudio: opts.audio,
      mic: opts.mic,
      // Only tabCapture mutes the source tab, so only it needs playback.
      ...(stream ? { stream, monitorAudio: opts.streamKind === 'tab' } : {}),
    });
  } catch (e) {
    set({ state: 'idle' });
    if (e instanceof RecordingError) throw e;
    const name = (e as DOMException).name;
    if (name === 'NotAllowedError' || name === 'AbortError') {
      throw new RecordingError(
        'picker-cancelled',
        `Nothing was chosen to record (${(e as Error).message || name}).`,
      );
    }
    throw new RecordingError('internal', (e as Error).message);
  }
  pendingTitle = opts.title;
  const id = crypto.randomUUID();
  // Held while live so the library page never offers to "recover" a recording still in progress.
  let release = () => {};
  void navigator.locks?.request(
    `cuecast-rec-${id}`,
    () => new Promise<void>((res) => (release = res)),
  );
  crash = {
    id,
    release: () => release(),
    chain: store
      .beginPending({
        id,
        startedAt: Date.now(),
        updatedAt: Date.now(),
        mime: baseMime(r.mimeType),
        codecMime: r.mimeType || undefined,
        title: opts.title,
        markers: [],
        elapsedMs: 0,
        chunkCount: 0,
      })
      .catch(() => {}),
  };
  set({ markers: [], agent: opts.agent ?? null, sources: r.sources });
}

function live(): ScreenRecorder {
  const r = recorder;
  if (!r || (r.state !== 'recording' && r.state !== 'paused')) {
    throw new RecordingError('not-recording', 'Nothing is being recorded.');
  }
  return r;
}

export function addMarker(label?: string): Marker {
  const r = live();
  const m = r.addMarker(label?.trim() || `Marker ${r.currentMarkers.length + 1}`);
  set({ markers: [...r.currentMarkers] });
  const c = crash;
  if (c) {
    const markers = [...r.currentMarkers];
    c.chain = c.chain.then(() => store.updatePending(c.id, { markers })).catch(() => {});
  }
  return m;
}

export const setSource = (source: SourceName, on: boolean) => live().setSource(source, on);
export const drawScreen = (canvas: OffscreenCanvas, width: number): boolean =>
  !!recorder?.drawScreen(canvas, width);

/**
 * Moves the camera in a running recording. With none running, remembers the place for the next
 * preview; while one runs, the toolbar says what to remember, as it knows the page.
 */
export function setCameraPosition(position: BubblePosition): void {
  // Not announced: a drag sends many of these, and the next report carries it anyway.
  if (recorder && recorder.state !== 'idle') recorder.setCameraPosition(position);
  else writePrefs({ cameraPosition: position });
}
export const pauseRecording = () => live().pause();
export const resumeRecording = () => live().resume();

/** Stops without saving anything. */
export function discardRecording(): void {
  const r = live();
  discarding = true;
  void r.stop().catch(() => {
    discarding = false;
  });
}

export function stopRecording(): Promise<StoredRecording | null> {
  const r = live();
  const saved = new Promise<StoredRecording | null>((resolve) => stopWaiters.push(resolve));
  void r.stop().catch(() => {});
  return saved;
}

export async function screenshot() {
  const track = live().videoTrack;
  if (!track || track.readyState !== 'live')
    throw new RecordingError('not-recording', 'The capture has ended.');
  return captureFrame(track);
}
