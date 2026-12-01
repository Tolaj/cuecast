'use client';

import {
  FRAME_RATES,
  RESOLUTIONS,
  bubbleRect,
  formatDuration,
  isCameraSupported,
  resolutionLabel,
  type CaptureSource,
  type SourceName,
} from '@cuecast/core';
import {
  Button,
  DragHint,
  Kbd,
  MarkerIcon,
  MoveBadge,
  PauseIcon,
  PlayIcon,
  Spinner,
  cx,
  useCircleDrag,
} from '@cuecast/ui';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { liveVideoTrack } from '@/lib/recording';
import { listMicrophones, useRecordingPrefs, type Microphone } from '@/lib/recording-prefs';
import type { RecorderApi } from '@/lib/use-recorder';
import { KeepOnTopButton, openFloating } from '../FloatingControls';
import { ChoiceMenu } from './ChoiceMenu';

const SOURCES: { value: CaptureSource; label: string }[] = [
  { value: 'tab', label: 'Tab' },
  { value: 'window', label: 'Window' },
  { value: 'screen', label: 'Screen' },
];

/** The pill-shaped bar that starts a recording. */
export function IdleRecorder({ recorder }: { recorder: RecorderApi }) {
  const [source, setSource] = useState<CaptureSource>('tab');
  const [prefs, update] = useRecordingPrefs();
  const [starting, setStarting] = useState(false);
  const [cameraSupported, setCameraSupported] = useState(false);
  useEffect(() => setCameraSupported(isCameraSupported()), []);
  const [mics, setMics] = useState<Microphone[] | 'blocked' | null>(null);
  const loadMics = () =>
    void listMicrophones()
      .then(setMics)
      .catch(() => setMics('blocked'));
  const found = Array.isArray(mics) ? mics : [];
  const chosen = found.find((m) => m.id === prefs.micDeviceId) ?? found[0];
  const { resolution, frameRate } = prefs.quality;

  const input = (label: string, short: string, on: boolean, set: (v: boolean) => void) => (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => set(!on)}
      className="h-10 rounded-full border border-line px-4 text-[13px] hover:bg-raised"
    >
      {short} <span className="text-faint">{on ? 'on' : 'off'}</span>
    </button>
  );

  return (
    <>
      {!recorder.supported && (
        <p role="alert" className="mb-3 rounded-2xl bg-warn-soft px-4 py-3 text-sm text-warn">
          Screen recording isn&apos;t available in this browser. Use Chrome, Edge or Firefox on a
          computer. You can still watch shared links here.
        </p>
      )}
      {/* What to record and the button on top; what to record it with underneath. */}
      <div className="flex flex-wrap items-center gap-2 rounded-[28px] border border-line bg-surface p-2">
        <div role="radiogroup" aria-label="What to record" className="flex gap-0.5">
          {SOURCES.map((s) => (
            <button
              key={s.value}
              type="button"
              role="radio"
              aria-checked={source === s.value}
              onClick={() => setSource(s.value)}
              className={cx(
                'h-10 rounded-full px-4 text-[13px] font-semibold',
                source === s.value ? 'bg-ink text-bg' : 'text-muted hover:text-ink',
              )}
            >
              {s.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={!recorder.supported || starting}
          aria-busy={starting || undefined}
          onClick={async () => {
            setStarting(true);
            const started = recorder.start({
              source,
              systemAudio: prefs.systemAudio,
              mic: prefs.mic,
              micDeviceId: prefs.micDeviceId ?? undefined,
              camera: cameraSupported && prefs.camera,
              quality: prefs.quality,
            });
            // Float the controls right away (this click is what lets Chrome do it), so they're
            // there when you switch to the tab, window or app you're recording.
            void openFloating().catch(() => {});
            await started;
            setStarting(false);
          }}
          className="ml-auto inline-flex h-11 items-center gap-2.5 rounded-full bg-ink px-6 text-sm font-semibold text-bg hover:opacity-85 disabled:opacity-50"
        >
          {starting ? (
            <Spinner />
          ) : (
            <span className="h-2.5 w-2.5 rounded-full bg-[rgb(209_26_26)]" aria-hidden="true" />
          )}
          Start recording
        </button>
        <div className="flex basis-full flex-wrap items-center gap-2 border-t border-line pt-2">
          {input('Tab and system audio', 'Audio', prefs.systemAudio, (systemAudio) =>
            update({ systemAudio }),
          )}
          <ChoiceMenu
            label="Microphone"
            short="Mic"
            summary={prefs.mic ? (chosen ? chosen.label : 'on') : 'off'}
            onOpen={loadMics}
            groups={[
              {
                title: 'Microphone',
                note:
                  mics === 'blocked'
                    ? 'Blocked. Allow the microphone in your browser, then open this again.'
                    : mics === null
                      ? 'Looking for microphones…'
                      : undefined,
                choices: [
                  ...found.map((m) => ({
                    key: m.id,
                    label: m.label,
                    checked: prefs.mic && m.id === chosen?.id,
                    onSelect: () => update({ mic: true, micDeviceId: m.id }),
                  })),
                  {
                    key: 'none',
                    label: 'No microphone',
                    checked: !prefs.mic,
                    onSelect: () => update({ mic: false }),
                  },
                ],
              },
            ]}
          />
          {cameraSupported &&
            input('Camera', 'Camera', prefs.camera, (camera) => update({ camera }))}
          <ChoiceMenu
            label="Video quality"
            short="Quality"
            summary={`${resolutionLabel(resolution)}${frameRate === 60 ? ' · 60 fps' : ''}`}
            groups={[
              {
                title: 'Resolution',
                choices: RESOLUTIONS.map((r) => ({
                  key: r,
                  label: resolutionLabel(r),
                  checked: r === resolution,
                  onSelect: () => update({ quality: { resolution: r, frameRate } }),
                })),
              },
              {
                title: 'Frame rate',
                choices: FRAME_RATES.map((f) => ({
                  key: String(f),
                  label: `${f} fps`,
                  checked: f === frameRate,
                  onSelect: () => update({ quality: { resolution, frameRate: f } }),
                })),
              },
            ]}
          />
        </div>
      </div>
    </>
  );
}

const LIVE_SWITCHES: { source: SourceName; off: string; on: string }[] = [
  { source: 'mic', off: 'Mute mic', on: 'Unmute mic' },
  { source: 'camera', off: 'Turn camera off', on: 'Turn camera on' },
  { source: 'system', off: 'Mute audio', on: 'Unmute audio' },
];

/** Timer, controls and markers while a recording runs. */
export function LiveRecorder({ recorder }: { recorder: RecorderApi }) {
  const [label, setLabel] = useState('');
  const paused = recorder.state === 'paused';
  const { addMarker } = recorder;

  // "M" adds a marker, unless the user is typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.key.toLowerCase() !== 'm' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      e.preventDefault();
      addMarker();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [addMarker]);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="flex flex-wrap items-center gap-7 rounded-card border border-line bg-surface p-7">
        <div className="min-w-0 flex-[1_1_360px]">
          <p
            className={cx(
              'flex items-center gap-2 font-semibold',
              paused ? 'text-muted' : 'text-rec',
            )}
          >
            <span
              className={cx(
                'h-2.5 w-2.5 rounded-full',
                paused ? 'bg-faint' : 'animate-rec-pulse bg-rec',
              )}
              aria-hidden="true"
            />
            {paused ? 'Paused' : 'Recording'}
          </p>
          <p
            className="mt-5 font-mono text-[72px] font-medium leading-none tracking-[-0.05em] tabular-nums sm:text-[96px]"
            data-testid="timer"
          >
            {formatDuration(recorder.elapsedMs)}
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-2.5">
            <Button onClick={paused ? recorder.resume : recorder.pause}>
              {paused ? <PlayIcon /> : <PauseIcon />}
              {paused ? 'Resume' : 'Pause'}
            </Button>
            <Button onClick={() => recorder.addMarker()}>
              <MarkerIcon />
              Add marker <Kbd>M</Kbd>
            </Button>
            {LIVE_SWITCHES.map(({ source, off, on }) => {
              const value = recorder.sources[source];
              // Shared sound can be added to a recording that started without it.
              if (value === null && source !== 'system') return null;
              return (
                <Button key={source} onClick={() => void recorder.setSource(source, !value)}>
                  {value === null ? 'Add sound' : value ? off : on}
                </Button>
              );
            })}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
            <Button variant="ink" onClick={recorder.stop}>
              Stop and save
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                if (window.confirm('Discard this recording? Nothing will be saved.')) {
                  recorder.discard();
                }
              }}
            >
              Discard
            </Button>
            <KeepOnTopButton className="ml-auto h-10" />
          </div>
        </div>
        <LivePreview paused={paused} recorder={recorder} />
      </div>

      <div className="rounded-card border border-line bg-surface p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold tracking-normal">Markers</h2>
          <span className="text-xs tabular-nums text-muted">{recorder.markers.length}</span>
        </div>
        {recorder.markers.length === 0 ? (
          <p className="mt-4 text-sm text-muted">
            Add a marker before each step. They become chapters in the player.
          </p>
        ) : (
          <ol className="mt-4 space-y-1 text-sm" aria-live="polite">
            {recorder.markers.map((m, i) => (
              <li
                key={`${m.atMs}-${i}`}
                className={cx(
                  'flex gap-3 rounded-xl px-3 py-2',
                  i === recorder.markers.length - 1 && 'bg-raised',
                )}
              >
                <span className="w-11 shrink-0 font-mono text-xs leading-5 text-muted">
                  {formatDuration(m.atMs)}
                </span>
                {m.label}
              </li>
            ))}
          </ol>
        )}
        <form
          className="mt-4 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            recorder.addMarker(label);
            setLabel('');
          }}
        >
          <label className="sr-only" htmlFor="marker-label">
            Marker label
          </label>
          <input
            id="marker-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={200}
            placeholder="Label the next marker"
            className="min-w-0 flex-1 rounded-full border border-line bg-bg px-4 py-2 text-sm placeholder:text-faint"
          />
          <Button type="submit" variant="ink" size="sm">
            Add
          </Button>
        </form>
      </div>
    </div>
  );
}

/**
 * Your camera's circle on the live preview, to drag: the preview shows the recording itself, so
 * this only lies over the circle that is drawn in it.
 */
function CameraHandle({
  stage,
  recorder,
}: {
  stage: RefObject<HTMLElement | null>;
  recorder: RecorderApi;
}) {
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [moved, setMoved] = useState(false);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const watch = new ResizeObserver(() =>
      setBox({ width: el.clientWidth, height: el.clientHeight }),
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [stage]);

  const { picture, cameraPosition: position } = recorder;
  const aspect = picture ? picture.width / picture.height : 0;
  // Where the video lies inside its box, which it fits without cropping.
  const width = Math.min(box.width, box.height * aspect);
  const height = aspect ? width / aspect : 0;
  const left = (box.width - width) / 2;
  const top = (box.height - height) / 2;
  const circle = bubbleRect(width, height, position);
  const { handlers, dragging } = useCircleDrag(
    () => {
      const el = stage.current!;
      const outer = el.getBoundingClientRect();
      const first = bubbleRect(width, height, { x: 0, y: 0 });
      const last = bubbleRect(width, height, { x: 1, y: 1 });
      return {
        left: outer.left + el.clientLeft + left + first.x,
        top: outer.top + el.clientTop + top + first.y,
        width: last.x - first.x,
        height: last.y - first.y,
      };
    },
    position,
    (to) => {
      setMoved(true);
      recorder.setCameraPosition(to);
    },
  );
  if (recorder.sources.camera !== true || !width) return null;

  return (
    <>
      {!moved && !dragging && <DragHint position={position} />}
      <button
        type="button"
        aria-label="Move your camera"
        title="Drag to move your camera"
        {...handlers}
        className={cx(
          'absolute touch-none rounded-full ring-inset hover:ring-2 hover:ring-white',
          dragging ? 'cursor-grabbing ring-2 ring-white' : 'cursor-grab',
        )}
        style={{
          left: left + circle.x,
          top: top + circle.y,
          width: circle.size,
          height: circle.size,
        }}
      >
        <span className="on-black">
          <MoveBadge />
        </span>
      </button>
    </>
  );
}

/** What is being captured, live. Muted: the recording keeps its audio. */
function LivePreview({ paused, recorder }: { paused: boolean; recorder: RecorderApi }) {
  const ref = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLElement>(null);
  const [has, setHas] = useState(false);
  useEffect(() => {
    const track = liveVideoTrack();
    const v = ref.current;
    setHas(!!track);
    if (!track || !v) return;
    v.srcObject = new MediaStream([track]);
    void v.play().catch(() => {});
    return () => {
      v.srcObject = null;
    };
  }, []);
  return (
    <figure
      ref={stage}
      className="relative m-0 aspect-video w-full max-w-[440px] flex-[1_1_280px] overflow-hidden rounded-2xl border border-line bg-black"
    >
      <video
        ref={ref}
        muted
        playsInline
        aria-label="Live preview of what is being recorded"
        className={cx('h-full w-full object-contain', paused && 'opacity-40')}
      />
      {!has && (
        <figcaption className="absolute inset-0 grid place-items-center text-sm text-white/70">
          Preview not available
        </figcaption>
      )}
      {paused && has && (
        <figcaption className="absolute inset-0 grid place-items-center text-sm font-semibold text-white">
          Paused
        </figcaption>
      )}
      <span className="absolute left-3 top-3 rounded-full bg-black/70 px-2.5 py-1 text-xs font-semibold text-white">
        Live preview
      </span>
      {has && <CameraHandle stage={stage} recorder={recorder} />}
    </figure>
  );
}
