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
  CameraIcon,
  CameraOffIcon,
  DragHint,
  MarkerIcon,
  MicIcon,
  MicOffIcon,
  MoveBadge,
  PauseIcon,
  PipIcon,
  PlayIcon,
  ScreenIcon,
  SlidersIcon,
  SpeakerIcon,
  SpeakerOffIcon,
  Spinner,
  StopIcon,
  TabIcon,
  TrashIcon,
  WindowIcon,
  cx,
  useCircleDrag,
} from '@cuecast/ui';
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { audioLevel, liveVideoTrack } from '@/lib/recording';
import { listMicrophones, useRecordingPrefs, type Microphone } from '@/lib/recording-prefs';
import type { RecorderApi } from '@/lib/use-recorder';
import { KeepOnTopPill, openFloating } from '../FloatingControls';
import { RELEASE_CAMERA, RETURN_CAMERA } from './CameraPreview';
import { ChoiceMenu } from './ChoiceMenu';

const SOURCES: { value: CaptureSource; label: string; icon: ReactNode }[] = [
  { value: 'tab', label: 'Tab', icon: <TabIcon width={17} height={17} /> },
  { value: 'window', label: 'Window', icon: <WindowIcon width={17} height={17} /> },
  { value: 'screen', label: 'Screen', icon: <ScreenIcon width={17} height={17} /> },
];

const BARS = 44;
/** What the waveform shows before there is any sound to show. */
const IDLE_WAVE = [
  10, 22, 34, 18, 40, 26, 12, 30, 44, 20, 8, 28, 36, 14, 24, 6, 3, 9, 18, 38, 26, 48, 52, 34, 24,
  16, 30, 10,
];

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

/** Sound, as bars: the last few seconds, with a red one for now. Quiet before it starts. */
function Wave({ live, paused }: { live: boolean; paused: boolean }) {
  const [levels, setLevels] = useState<number[]>([]);
  useEffect(() => {
    if (!live) {
      setLevels([]);
      return;
    }
    if (paused) return;
    const t = setInterval(() => setLevels((l) => [...l, audioLevel() ?? 0].slice(-BARS)), 100);
    return () => clearInterval(t);
  }, [live, paused]);

  const heights = live ? levels.map((v) => 4 + Math.min(1, v * 2.2) * 52) : IDLE_WAVE;
  return (
    <div aria-hidden="true" className="flex h-14 items-center gap-[3px]">
      {Array.from({ length: BARS }, (_, i) => {
        const h = heights[i];
        if (h === undefined) {
          return <i key={i} className="h-0.5 min-w-[2px] flex-1 rounded-full bg-ink/18" />;
        }
        const head = live && i === heights.length - 1;
        return (
          <i
            key={i}
            style={{ height: h }}
            className={cx(
              'min-w-[2px] flex-1 rounded-full',
              head ? 'bg-[#E0523F]' : live ? 'bg-ink/70' : 'bg-ink/22',
            )}
          />
        );
      })}
    </div>
  );
}

/** A round button of the recorder. */
function Round({
  label,
  onClick,
  disabled,
  big,
  red,
  light,
  pressed,
  children,
}: {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  big?: boolean;
  red?: boolean;
  /** The stop button, lit while there is something to stop. */
  light?: boolean;
  pressed?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'grid shrink-0 place-items-center rounded-full transition disabled:cursor-not-allowed',
        big ? 'h-16 w-16' : 'h-[52px] w-[52px]',
        red
          ? 'bg-[#E0523F] text-white shadow-[0_8px_20px_rgb(224_82_63/0.35)] hover:brightness-110 disabled:opacity-60'
          : light
            ? 'bg-ink text-bg hover:opacity-85'
            : 'bg-raised text-ink hover:bg-line disabled:text-[#B4B5C0] disabled:hover:bg-raised',
      )}
    >
      {children}
    </button>
  );
}

/** A small round toggle in the row of choices. */
function Toggle({
  label,
  on,
  onClick,
  children,
}: {
  label: string;
  on: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cx('grid h-8 w-8 place-items-center rounded-full', on ? ON : OFF)}
    >
      {children}
    </button>
  );
}

/** The recorder is one size, ready or recording, and so is the row it sits in. */
export const HERO_ROW =
  'grid items-stretch gap-5 min-[1260px]:h-[284px] min-[1260px]:grid-cols-[340px_minmax(0,1fr)]';

/** The look of the small round buttons and pills, so both states match. */
const ON = 'bg-surface text-ink shadow-[inset_0_0_0_1px_#D9D7D0] hover:bg-raised';
const OFF = 'bg-raised text-faint hover:bg-line';
const PILL = 'bg-raised text-ink hover:bg-line';

/** One of the three big buttons, with its name under it on one line for all three. */
function Labeled({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1.5 text-[11px] text-muted">
      <div className="grid h-16 place-items-center">{children}</div>
      <span aria-hidden="true">{caption}</span>
    </div>
  );
}

const shell =
  'flex h-[284px] w-full max-w-[480px] flex-col gap-3 rounded-[28px] bg-surface p-4 text-ink shadow-[0_0_0_1px_var(--line)] min-[1260px]:max-w-none';

/** The recorder before you start: sound meter, the choices, and one red button. */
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

  const [cameraDenied, setCameraDenied] = useState(false);
  // Turned on only once the browser says yes, so the preview and the recording can use it.
  const toggleCamera = async () => {
    if (prefs.camera) return update({ camera: false });
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      for (const t of stream.getTracks()) t.stop();
      setCameraDenied(false);
      update({ camera: true });
    } catch {
      setCameraDenied(true);
    }
  };

  const start = async () => {
    setStarting(true);
    // The camera preview lets go of the camera first, so the recording gets it alone.
    window.dispatchEvent(new Event(RELEASE_CAMERA));
    await new Promise((r) => setTimeout(r, 200));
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
    window.dispatchEvent(new Event(RETURN_CAMERA));
    setStarting(false);
  };

  return (
    <div className={cx(shell, 'relative')}>
      {!recorder.supported && (
        <p role="alert" className="rounded-2xl bg-warn-soft px-4 py-3 text-sm text-warn">
          Screen recording isn&apos;t available in this browser. Use Chrome, Edge or Firefox on a
          computer. You can still watch shared links here.
        </p>
      )}
      <Wave live={false} paused={false} />
      {cameraDenied && (
        <p
          role="status"
          className="absolute left-4 right-4 top-[74px] z-10 rounded-xl bg-warn-soft px-3 py-2 text-xs text-warn"
        >
          Allow the camera in your browser&apos;s address bar to use it.
        </p>
      )}
      <div className="flex h-10 items-center gap-3">
        <span className="h-2.5 w-2.5 rounded-full bg-[#E0523F]" aria-hidden="true" />
        <span className="text-[32px] font-light leading-none tracking-[-0.02em] tabular-nums">
          00:00
        </span>
        <p className="ml-auto text-right font-mono text-[10px] uppercase leading-relaxed tracking-[0.14em] text-muted">
          Ready when you are
          <span className="block text-faint">Stays on this device</span>
        </p>
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 [&>:first-child]:justify-self-start [&>:last-child]:justify-self-end">
        <ChoiceMenu
          label="What to record"
          short="Record"
          summary={SOURCES.find((o) => o.value === source)?.label ?? 'Tab'}
          iconOnly
          buttonClassName={ON}
          icon={SOURCES.find((o) => o.value === source)?.icon}
          groups={[
            {
              title: 'What to record',
              choices: SOURCES.map((o) => ({
                key: o.value,
                label: o.label,
                icon: o.icon,
                checked: o.value === source,
                onSelect: () => setSource(o.value),
              })),
            },
          ]}
        />
        <div className="flex items-center gap-1.5">
          <Toggle
            label="Tab and system audio"
            on={prefs.systemAudio}
            onClick={() => update({ systemAudio: !prefs.systemAudio })}
          >
            {prefs.systemAudio ? (
              <SpeakerIcon width={16} height={16} />
            ) : (
              <SpeakerOffIcon width={16} height={16} />
            )}
          </Toggle>
          <ChoiceMenu
            label="Microphone"
            short="Mic"
            summary={prefs.mic ? (chosen ? chosen.label : 'on') : 'off'}
            iconOnly
            buttonClassName={prefs.mic ? ON : OFF}
            icon={
              prefs.mic ? <MicIcon width={16} height={16} /> : <MicOffIcon width={16} height={16} />
            }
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
          {cameraSupported && (
            <Toggle label="Camera" on={prefs.camera} onClick={() => void toggleCamera()}>
              {prefs.camera ? (
                <CameraIcon width={16} height={16} />
              ) : (
                <CameraOffIcon width={16} height={16} />
              )}
            </Toggle>
          )}
        </div>
        <ChoiceMenu
          label="Video quality"
          short="Quality"
          iconOnly
          buttonClassName={PILL}
          icon={<SlidersIcon width={16} height={16} />}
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
      <div className="flex h-[88px] items-start justify-center gap-5">
        <Labeled caption="Marker">
          <Round label="Add marker" disabled>
            <MarkerIcon width={20} height={20} />
          </Round>
        </Labeled>
        <Labeled caption="Record">
          <Round
            big
            red
            label="Start recording"
            disabled={!recorder.supported || starting}
            onClick={() => void start()}
          >
            {starting ? (
              <Spinner />
            ) : (
              <span className="h-3.5 w-3.5 rounded-full bg-white" aria-hidden="true" />
            )}
          </Round>
        </Labeled>
        <Labeled caption="Stop">
          <Round label="Stop and save" disabled>
            <StopIcon width={18} height={18} />
          </Round>
        </Labeled>
      </div>
    </div>
  );
}

const LIVE_SWITCHES: {
  source: SourceName;
  off: string;
  on: string;
  icons: [ReactNode, ReactNode];
}[] = [
  {
    source: 'system',
    off: 'Mute audio',
    on: 'Unmute audio',
    icons: [
      <SpeakerIcon key="a" width={16} height={16} />,
      <SpeakerOffIcon key="b" width={16} height={16} />,
    ],
  },
  {
    source: 'mic',
    off: 'Mute mic',
    on: 'Unmute mic',
    icons: [
      <MicIcon key="a" width={16} height={16} />,
      <MicOffIcon key="b" width={16} height={16} />,
    ],
  },
  {
    source: 'camera',
    off: 'Turn camera off',
    on: 'Turn camera on',
    icons: [
      <CameraIcon key="a" width={16} height={16} />,
      <CameraOffIcon key="b" width={16} height={16} />,
    ],
  },
];

/** The recorder while it records, with the live picture and the markers beside it. */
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
    <div className={HERO_ROW}>
      <div className={shell}>
        <Wave live paused={paused} />
        <div className="flex h-10 items-center gap-3">
          <span
            className={cx(
              'h-2.5 w-2.5 rounded-full',
              paused ? 'bg-faint' : 'animate-rec-pulse bg-[#E0523F]',
            )}
            aria-hidden="true"
          />
          <span
            className="text-[32px] font-light leading-none tracking-[-0.02em] tabular-nums"
            data-testid="timer"
          >
            {clock(recorder.elapsedMs)}
          </span>
          <p className="ml-auto text-right font-mono text-[10px] uppercase leading-relaxed tracking-[0.14em] text-muted">
            <span className={paused ? 'text-muted' : 'text-[#C2412D]'}>
              {paused ? 'Paused' : 'Recording'}
            </span>
            <span className="block text-faint">M adds a marker</span>
          </p>
        </div>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 [&>:first-child]:justify-self-start [&>:last-child]:justify-self-end">
          <button
            type="button"
            aria-label="Discard"
            title="Discard this recording"
            onClick={() => {
              if (window.confirm('Discard this recording? Nothing will be saved.')) {
                recorder.discard();
              }
            }}
            className="grid h-8 w-8 place-items-center rounded-full bg-[#FCEBEB] text-[#A32D2D] hover:bg-[#F8DCDC]"
          >
            <TrashIcon width={15} height={15} />
          </button>
          <div className="flex items-center gap-1.5">
            {LIVE_SWITCHES.map(({ source, off, on, icons }) => {
              const value = recorder.sources[source];
              // Shared sound can be added to a recording that started without it.
              if (value === null && source !== 'system') return null;
              return (
                <button
                  key={source}
                  type="button"
                  aria-label={value === null ? 'Add sound' : value ? off : on}
                  title={value === null ? 'Add sound' : value ? off : on}
                  onClick={() => void recorder.setSource(source, !value)}
                  className={cx('grid h-8 w-8 place-items-center rounded-full', value ? ON : OFF)}
                >
                  {value ? icons[0] : icons[1]}
                </button>
              );
            })}
          </div>
          <KeepOnTopPill
            className="grid h-8 w-8 place-items-center rounded-full bg-raised text-ink hover:bg-line"
            onClassName="!bg-ink !text-bg shadow-none hover:!opacity-85"
          >
            <PipIcon width={16} height={16} />
          </KeepOnTopPill>
        </div>
        <div className="flex h-[88px] items-start justify-center gap-5">
          <Labeled caption="Marker">
            <Round label="Add marker" onClick={() => recorder.addMarker()}>
              <MarkerIcon width={20} height={20} />
            </Round>
          </Labeled>
          <Labeled caption={paused ? 'Resume' : 'Pause'}>
            <Round
              big
              red
              label={paused ? 'Resume' : 'Pause'}
              onClick={paused ? recorder.resume : recorder.pause}
            >
              {paused ? <PlayIcon width={24} height={24} /> : <PauseIcon width={24} height={24} />}
            </Round>
          </Labeled>
          <Labeled caption="Stop">
            <Round light label="Stop and save" onClick={recorder.stop}>
              <StopIcon width={18} height={18} />
            </Round>
          </Labeled>
        </div>
      </div>

      <div className="flex min-h-0 min-w-0 flex-col gap-4 rounded-[28px] bg-surface p-4 [container-type:inline-size] min-[1260px]:flex-row">
        <LivePreview paused={paused} recorder={recorder} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col min-[1260px]:min-w-[190px]">
          <h2 className="text-sm font-semibold tracking-normal">
            Chapters <span className="font-normal text-muted">{recorder.markers.length}</span>
          </h2>
          {recorder.markers.length === 0 ? (
            <p className="mt-3 text-sm text-muted">
              Add a marker before each step. They become chapters in the player.
            </p>
          ) : (
            <ol className="mt-2 min-h-0 flex-1 overflow-y-auto text-sm" aria-live="polite">
              {recorder.markers.map((m, i) => (
                <li
                  key={`${m.atMs}-${i}`}
                  className={cx(
                    'flex items-center gap-3 border-t border-line py-2.5',
                    i === recorder.markers.length - 1 &&
                      '-mx-2 rounded-xl border-transparent bg-raised px-2',
                  )}
                >
                  <span className="w-10 shrink-0 font-mono text-xs text-muted">
                    {formatDuration(m.atMs)}
                  </span>
                  <span className="min-w-0 truncate">{m.label}</span>
                </li>
              ))}
            </ol>
          )}
          <form
            className="mt-auto flex gap-2 pt-4"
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
              placeholder="Chapter name"
              className="min-w-0 flex-1 rounded-full bg-raised px-4 py-2 text-sm placeholder:text-faint"
            />
            <Button type="submit" variant="ink" size="sm">
              Add
            </Button>
          </form>
        </div>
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
  // Where the video lies inside its box, which it fits exactly.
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
  const ratio = recorder.picture ? recorder.picture.width / recorder.picture.height : 16 / 10;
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
      style={
        {
          aspectRatio: ratio,
          // As tall as the card allows, but never so wide that the chapters lose their room.
          '--fh': `min(100%, calc((100cqw - 206px) / ${ratio}))`,
        } as CSSProperties
      }
      className="relative m-0 w-full overflow-hidden rounded-[22px] bg-[#ECEAE5] min-[1260px]:h-[var(--fh)] min-[1260px]:w-auto min-[1260px]:flex-none min-[1260px]:self-center"
    >
      <video
        ref={ref}
        muted
        playsInline
        aria-label="Live preview of what is being recorded"
        className={cx('h-full w-full object-cover', paused && 'opacity-40')}
      />
      {!has && (
        <figcaption className="absolute inset-0 grid place-items-center text-sm text-muted">
          Preview not available
        </figcaption>
      )}
      {paused && has && (
        <figcaption className="absolute inset-0 grid place-items-center text-sm font-semibold text-ink">
          Paused
        </figcaption>
      )}
      <span className="absolute left-3 top-3 rounded-full bg-[#14152E]/75 px-3 py-1 text-xs font-medium text-white">
        Live preview
      </span>
      {has && <CameraHandle stage={stage} recorder={recorder} />}
    </figure>
  );
}
