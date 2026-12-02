'use client';

import {
  BOTTOM_LEFT,
  NO_SOURCES,
  ScreenRecorder,
  baseMime,
  captureFrame,
  defaultRecordingName,
  downloadBlob,
  extFor,
  makeThumbnail,
  safeFilename,
  type BubblePosition,
  type CaptureSource,
  type Picture,
  type RecorderState,
  type RecordingResult,
  type SourceName,
  type Sources,
  type StoredRecording,
  type VideoQuality,
  bubblePosition,
  bubbleRect,
  captureStage,
  placeCircle,
} from '@cuecast/core';
import type { Marker } from '@cuecast/protocol';
import { NO_SOUND_WARNING } from '@cuecast/ui';
import { useSyncExternalStore } from 'react';
import { saveRecording, store } from './library';
import { cameraSpot, pageView } from './camera-spot';
import { loadPrefs, saveCameraPosition } from './recording-prefs';
import { toast } from './toast';

/**
 * One recorder per tab, shared by the page UI and the agent bridge, so a recording an agent starts
 * shows up on screen and the human can pause or stop it.
 */

export interface StartOptions {
  source: CaptureSource;
  systemAudio: boolean;
  mic: boolean;
  /** Microphone and quality default to the ones chosen on this browser. */
  micDeviceId?: string | undefined;
  quality?: VideoQuality | undefined;
  /** Off unless asked for: an agent never turns the camera on. */
  camera?: boolean | undefined;
  title?: string | undefined;
  /** Set when an AI agent asked for the recording (shown in a banner). */
  agent?: string | undefined;
}

export interface RecordingSnapshot {
  state: RecorderState | 'starting';
  elapsedMs: number;
  markers: Marker[];
  agent: string | null;
  /** The microphone, camera and shared sound of the running recording. */
  sources: Sources;
  /** The recorded picture's size, once known. */
  picture: Picture | null;
  /** Where the camera's circle is drawn in it. */
  cameraPosition: BubblePosition;
  /** The screen's sound was asked for and the browser didn't give it. */
  soundMissing: boolean;
  /** An agent asked to record but the browser needs a click on "Choose what to share". */
  pendingAgentStart: { agent: string | null; source: CaptureSource } | null;
}

export class RecordingError extends Error {
  constructor(
    readonly code:
      'already-recording' | 'not-recording' | 'picker-cancelled' | 'picker-timeout' | 'unsupported',
    message: string,
  ) {
    super(message);
  }
}

const PICKER_WAIT_MS = 60_000;

let snap: RecordingSnapshot = {
  state: 'idle',
  elapsedMs: 0,
  markers: [],
  agent: null,
  sources: NO_SOURCES,
  picture: null,
  cameraPosition: BOTTOM_LEFT,
  soundMissing: false,
  pendingAgentStart: null,
};
const listeners = new Set<() => void>();
const SERVER: RecordingSnapshot = snap;

function set(patch: Partial<RecordingSnapshot>): void {
  snap = { ...snap, ...patch };
  for (const l of listeners) l();
}

let recorder: ScreenRecorder | null = null;
let ticker: ReturnType<typeof setInterval> | null = null;
let pendingTitle: string | undefined;
/** Set while the person throws the current recording away: stopping then saves nothing. */
let discarding = false;

/**
 * Crash safety: every 1 s timeslice is written to IndexedDB while recording, so a closed or crashed
 * tab can be recovered on the next visit. Writes are chained to keep them in order. A Web Lock named
 * after the session is held while it's live, so other tabs don't offer to "recover" it.
 */
let crash: { id: string; chain: Promise<void>; release: () => void } | null = null;

function beginCrashSafety(r: ScreenRecorder, title: string | undefined): void {
  const id = crypto.randomUUID();
  let release = () => {};
  if (navigator.locks?.request) {
    void navigator.locks.request(
      `cuecast-rec-${id}`,
      () => new Promise<void>((res) => (release = res)),
    );
  }
  const chain = store
    .beginPending({
      id,
      startedAt: Date.now(),
      updatedAt: Date.now(),
      mime: baseMime(r.mimeType),
      codecMime: r.mimeType || undefined,
      title,
      markers: [],
      elapsedMs: 0,
      chunkCount: 0,
    })
    .catch(() => {});
  crash = { id, chain, release: () => release() };
}

function writeChunk(chunk: Blob, index: number): void {
  const c = crash;
  const r = recorder;
  if (!c || !r) return;
  const progress = { elapsedMs: Math.round(r.elapsedMs), markers: [...r.currentMarkers] };
  c.chain = c.chain.then(() => store.putPendingChunk(c.id, index, chunk, progress)).catch(() => {});
}

/** The recording was saved for real: drop the crash copy. */
function endCrashSafety(saved: boolean): void {
  const c = crash;
  crash = null;
  if (!c) return;
  void c.chain.then(async () => {
    // If saving failed, keep the crash copy so the recording can still be recovered.
    if (saved) await store.deletePending(c.id).catch(() => {});
    c.release();
  });
}
const stopWaiters: ((r: StoredRecording | null) => void)[] = [];
let pendingStart: {
  opts: StartOptions;
  resolve: () => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
} | null = null;

async function persist(
  result: RecordingResult,
  title: string | undefined,
): Promise<StoredRecording | null> {
  if (!result.blob.size) {
    toast('Nothing was recorded.', 'warn');
    return null;
  }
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
  try {
    await saveRecording(rec);
    toast('Saved in this browser.');
  } catch (e) {
    toast(
      `Couldn't save to this browser: ${(e as Error).message}. Downloading instead.`,
      'error',
      8000,
    );
    downloadBlob(rec.blob, `${safeFilename(rec.name)}.${extFor(rec.mime)}`);
  }
  return rec;
}

function getRecorder(): ScreenRecorder {
  recorder ??= new ScreenRecorder({
    onStateChange: (state) => {
      set({ state });
      if (ticker) clearInterval(ticker);
      ticker = null;
      // Tick the timer only while live, so idle tabs stay idle.
      if (state === 'recording' || state === 'paused') {
        ticker = setInterval(() => set({ elapsedMs: recorder?.elapsedMs ?? 0 }), 250);
      }
    },
    onChunk: writeChunk,
    onSourcesChange: (sources) => set({ sources }),
    // The circle is placed with the first frame, so it is read again with the picture.
    onPictureChange: () =>
      set({
        picture: recorder?.picture ?? null,
        cameraPosition: recorder?.cameraPosition ?? snap.cameraPosition,
      }),
    // Also fires when the browser's own "Stop sharing" bar ends the capture.
    onStop: (result) => {
      const title = pendingTitle;
      pendingTitle = undefined;
      set({
        markers: [],
        elapsedMs: 0,
        agent: null,
        sources: NO_SOURCES,
        picture: null,
        soundMissing: false,
      });
      if (discarding) {
        discarding = false;
        // Drop the crash copy too, so it isn't offered for recovery later.
        endCrashSafety(true);
        for (const w of stopWaiters.splice(0)) w(null);
        toast('Recording discarded.');
        return;
      }
      void persist(result, title).then((rec) => {
        endCrashSafety(!!rec);
        for (const w of stopWaiters.splice(0)) w(rec);
      });
    },
    onError: (e) => toast(`Recording error: ${e.message}`, 'error'),
  });
  return recorder;
}

export const isRecordingSupported = (): boolean => ScreenRecorder.isSupported();

/** How loud the sound being recorded is, 0 to 1, for the live indicator. */
export function audioLevel(): number | null {
  return recorder?.level() ?? null;
}

/** The video being recorded right now, camera included, for a live preview. */
export function liveVideoTrack(): MediaStreamTrack | null {
  return recorder?.previewTrack ?? null;
}

/** The captured screen without the camera, and the camera by itself, for moving it around. */
export const liveScreenTrack = (): MediaStreamTrack | null => recorder?.videoTrack ?? null;
export const liveCameraTrack = (): MediaStreamTrack | null => recorder?.cameraTrack ?? null;

/** Moves the camera's circle in the running recording, and remembers the place. */
export function setCameraPosition(to: BubblePosition): void {
  // Dragging says where, never how large.
  const size = snap.cameraPosition.size;
  const position = size !== undefined && to.size === undefined ? { ...to, size } : to;
  recorder?.setCameraPosition(position);
  set({ cameraPosition: position });
  // Remembered as a place on the page, which is what the next preview starts from.
  const picture = snap.picture;
  if (!picture) return saveCameraPosition({ x: position.x, y: position.y });
  const view = pageView();
  const stage = captureStage(picture.surface, picture, view);
  const at = bubbleRect(stage.width, stage.height, position);
  saveCameraPosition(
    bubblePosition(view.innerWidth, view.innerHeight, stage.left + at.x, stage.top + at.y),
  );
}

const SOURCE_NAMES: Record<SourceName, string> = {
  mic: 'microphone',
  camera: 'camera',
  system: 'sound',
};

/** Switches the microphone, camera or shared sound of the running recording. */
export async function setSource(source: SourceName, on: boolean): Promise<boolean> {
  const adding = source === 'system' && snap.sources.system === null;
  // Adding sound opens the share box, and the camera may need your OK: Chrome shows both on this
  // tab, so bring it forward.
  if (adding || (source === 'camera' && on)) window.focus();
  try {
    await recorder?.setSource(source, on);
    if (adding) set({ soundMissing: false });
    return true;
  } catch {
    toast(
      adding
        ? 'No sound was added. Turn on the audio switch in the share box.'
        : `Couldn't turn on the ${SOURCE_NAMES[source]}. Allow it in your browser.`,
      'warn',
    );
    return false;
  }
}

async function doStart(opts: StartOptions): Promise<void> {
  const r = getRecorder();
  if (r.state !== 'idle') throw new RecordingError('already-recording', 'Already recording');
  set({ state: 'starting' });
  try {
    const prefs = loadPrefs();
    await r.start({
      source: opts.source,
      systemAudio: opts.systemAudio,
      mic: opts.mic,
      micDeviceId: opts.micDeviceId ?? prefs.micDeviceId ?? undefined,
      quality: opts.quality ?? prefs.quality,
      camera: !!opts.camera,
      // As large and where the page showed it, so the circle keeps its size when recording starts.
      cameraPosition: (picture) => {
        const spot = cameraSpot();
        return spot ? placeCircle(picture, spot) : prefs.cameraPosition;
      },
    });
  } catch (e) {
    set({ state: 'idle' });
    throw e;
  }
  pendingTitle = opts.title;
  beginCrashSafety(r, opts.title);
  const soundMissing = opts.systemAudio && r.sources.system === null;
  set({
    markers: [],
    agent: opts.agent ?? null,
    sources: r.sources,
    // The first frame may have arrived before the recording counted as started.
    picture: r.picture,
    cameraPosition: r.cameraPosition ?? loadPrefs().cameraPosition,
    soundMissing,
  });
  if (soundMissing) toast(NO_SOUND_WARNING, 'warn', 8000);
  if (r.micWasBlocked) toast('Microphone blocked. Recording without it.', 'warn');
  if (r.cameraWasBlocked) toast('Camera unavailable. Recording without it.', 'warn');
}

/** Started by a click in the page. Cancelling the picker isn't an error worth shouting about. */
export async function startRecording(opts: StartOptions): Promise<void> {
  try {
    await doStart(opts);
  } catch (e) {
    const name = (e as DOMException).name;
    if (name !== 'NotAllowedError' && name !== 'AbortError' && !(e instanceof RecordingError)) {
      toast(`Couldn't start recording: ${(e as Error).message}`, 'error');
    }
  }
}

/**
 * Started by an agent. Chrome opens the picker without a click; other browsers refuse until the
 * human interacts with the page, so we show a "Choose what to share" prompt and wait up to 60 s.
 */
export async function startForAgent(opts: StartOptions): Promise<void> {
  if (!isRecordingSupported())
    throw new RecordingError('unsupported', 'Screen recording isn’t available in this browser.');
  try {
    await doStart(opts);
  } catch (e) {
    if (e instanceof RecordingError) throw e;
    const name = (e as DOMException).name;
    if (name === 'NotAllowedError' || name === 'AbortError') {
      // Chrome reports a missing user gesture as NotAllowedError too, so only treat it as a cancel when
      // the page had user activation (the human really saw and closed the picker).
      if (navigator.userActivation?.hasBeenActive !== false) {
        throw new RecordingError('picker-cancelled', 'The human closed the picker.');
      }
    }
    await waitForPickerClick(opts);
  }
}

function waitForPickerClick(opts: StartOptions): Promise<void> {
  pendingStart?.reject(new RecordingError('picker-cancelled', 'Replaced by a newer request.'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingStart = null;
      set({ pendingAgentStart: null });
      reject(new RecordingError('picker-timeout', 'Nobody chose what to share within 60 seconds.'));
    }, PICKER_WAIT_MS);
    pendingStart = { opts, resolve, reject, timer };
    set({ pendingAgentStart: { agent: opts.agent ?? null, source: opts.source } });
  });
}

/** Called from the prompt's click handler, so the picker opens with a user gesture. */
export async function confirmAgentStart(): Promise<void> {
  const p = pendingStart;
  if (!p) return;
  pendingStart = null;
  clearTimeout(p.timer);
  set({ pendingAgentStart: null });
  try {
    await doStart(p.opts);
    p.resolve();
  } catch (e) {
    p.reject(
      e instanceof RecordingError
        ? e
        : new RecordingError('picker-cancelled', 'The human closed the picker.'),
    );
  }
}

export function declineAgentStart(): void {
  const p = pendingStart;
  if (!p) return;
  pendingStart = null;
  clearTimeout(p.timer);
  set({ pendingAgentStart: null });
  p.reject(new RecordingError('picker-cancelled', 'The human declined to record.'));
}

function requireLive(): ScreenRecorder {
  const r = recorder;
  if (!r || (r.state !== 'recording' && r.state !== 'paused')) {
    throw new RecordingError('not-recording', 'Nothing is being recorded.');
  }
  return r;
}

export function addMarker(label?: string): Marker {
  const r = requireLive();
  const m = r.addMarker(label?.trim() || `Marker ${r.currentMarkers.length + 1}`);
  set({ markers: [...r.currentMarkers] });
  // Markers matter most after a crash, so don't wait for the next chunk to store them.
  const c = crash;
  if (c) {
    const markers = [...r.currentMarkers];
    c.chain = c.chain.then(() => store.updatePending(c.id, { markers })).catch(() => {});
  }
  return m;
}

export function pauseRecording(): void {
  requireLive().pause();
  set({ elapsedMs: recorder?.elapsedMs ?? 0 });
}

export function resumeRecording(): void {
  requireLive().resume();
}

/** Stops and resolves with the saved recording (null if nothing was captured). */
export function stopRecording(): Promise<StoredRecording | null> {
  const r = requireLive();
  const saved = new Promise<StoredRecording | null>((resolve) => stopWaiters.push(resolve));
  void r.stop().catch(() => {});
  return saved;
}

/** Stops without saving anything. */
export function discardRecording(): void {
  const r = requireLive();
  discarding = true;
  void r.stop().catch(() => {
    discarding = false;
  });
}

export function elapsedMs(): number {
  return recorder?.elapsedMs ?? 0;
}

export async function screenshot(): Promise<{ blob: Blob; width: number; height: number }> {
  const track = requireLive().videoTrack;
  if (!track || track.readyState !== 'live')
    throw new RecordingError('not-recording', 'The capture has ended.');
  return captureFrame(track);
}

export function getRecordingSnapshot(): RecordingSnapshot {
  return snap;
}

export function useRecording(): RecordingSnapshot {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => snap,
    () => SERVER,
  );
}
