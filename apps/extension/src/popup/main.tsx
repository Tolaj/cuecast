import {
  FRAME_RATES,
  RESOLUTIONS,
  formatDuration,
  resolutionLabel,
  toQuality,
} from '@cuecast/core';
import type { FrameRate, Resolution } from '@cuecast/core';
import {
  CameraIcon,
  CameraOffIcon,
  MarkerIcon,
  MicIcon,
  MicOffIcon,
  PauseIcon,
  PlayIcon,
  ScreenIcon,
  SlidersIcon,
  SpeakerIcon,
  SpeakerOffIcon,
  StopIcon,
  TabIcon,
  TrashIcon,
  WindowIcon,
  cx,
} from '@cuecast/ui';
import { StrictMode, useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { openPermissionWindow } from '../shared/permission-window';
import { call, type ExtState } from '../shared/messages';
import { useExtState, usePref } from '../ui/hooks';
import '../ui/styles.css';

const AGENT_NAMES: Record<string, string> = {
  'claude-code': 'Claude Code',
  'claude-ai': 'Claude Desktop',
};
const agentLabel = (a: string) => AGENT_NAMES[a.toLowerCase()] ?? a;

type Source = 'tab' | 'window' | 'screen';
const SOURCES: { value: Source; label: string; icon: ReactNode }[] = [
  { value: 'tab', label: 'Tab', icon: <TabIcon width={17} height={17} /> },
  { value: 'window', label: 'Window', icon: <WindowIcon width={17} height={17} /> },
  { value: 'screen', label: 'Screen', icon: <ScreenIcon width={17} height={17} /> },
];

/** The offscreen recorder can't prompt, so the grant has to exist before recording starts. */
async function granted(name: 'microphone' | 'camera'): Promise<boolean> {
  try {
    const status = await navigator.permissions.query({ name: name as PermissionName });
    return status.state === 'granted';
  } catch {
    return false;
  }
}

const ON = 'bg-surface text-ink shadow-[inset_0_0_0_1px_#D9D7D0] hover:bg-raised';
const OFF = 'bg-raised text-faint hover:bg-line';
const PILL = 'bg-raised text-ink hover:bg-line';
const IDLE_WAVE = [
  10, 22, 34, 18, 40, 26, 12, 30, 44, 20, 8, 28, 36, 14, 24, 6, 3, 9, 18, 38, 26, 44, 40, 34, 24,
  16, 30, 10,
];

const choice = (name: string) => localStorage.getItem(`cuecast:pref:${name}`);

type Run = (fn: () => Promise<unknown>) => Promise<void>;

function Popup() {
  const state = useExtState();
  const [error, setError] = useState<string | null>(null);
  const live = state.recording === 'recording' || state.recording === 'paused';

  const run: Run = async (fn) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="app-theme w-[360px] bg-bg p-2 text-ink">
      {live ? <LiveCard state={state} run={run} /> : <ReadyCard run={run} />}
      {error && (
        <p role="alert" className="px-2 pt-2 text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

const card = 'flex flex-col gap-3 rounded-[28px] bg-surface p-4 shadow-[0_0_0_1px_var(--line)]';

/** A button of the card with its name under it. */
function Labeled({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1.5 text-[11px] text-muted">
      <div className="grid h-16 place-items-center">{children}</div>
      <span aria-hidden="true">{caption}</span>
    </div>
  );
}

function Round({
  label,
  onClick,
  disabled,
  light,
  children,
}: {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  light?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'grid h-[52px] w-[52px] place-items-center rounded-full transition disabled:cursor-not-allowed',
        light
          ? 'bg-ink text-bg hover:opacity-85'
          : 'bg-raised text-ink hover:bg-line disabled:text-[#B4B5C0] disabled:hover:bg-raised',
      )}
    >
      {children}
    </button>
  );
}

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

/** A round button that opens a small panel above it, closed by a click anywhere else. */
function PopMenu({
  label,
  buttonClassName,
  align,
  icon,
  children,
}: {
  label: string;
  buttonClassName: string;
  align: 'left' | 'right';
  icon: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cx('grid h-8 w-8 place-items-center rounded-full', buttonClassName)}
      >
        {icon}
      </button>
      {open && (
        <div
          className={cx(
            'absolute bottom-full z-10 mb-2 flex min-w-[168px] flex-col gap-0.5 rounded-2xl bg-surface p-1.5 shadow-[0_8px_28px_rgb(0_0_0/0.16),0_0_0_1px_var(--line)]',
            align === 'left' ? 'left-0' : 'right-0',
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}

function Option({
  label,
  checked,
  onSelect,
  icon,
}: {
  label: string;
  checked: boolean;
  onSelect: () => void;
  icon?: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      onClick={onSelect}
      className={cx(
        'flex h-8 items-center gap-2 rounded-xl px-2.5 text-left text-[13px] hover:bg-raised',
        checked ? 'font-semibold text-ink' : 'text-muted',
      )}
    >
      {icon}
      <span className="flex-1">{label}</span>
      {checked && <span aria-hidden="true">✓</span>}
    </button>
  );
}

const Heading = ({ children }: { children: ReactNode }) => (
  <p className="px-2.5 pb-0.5 pt-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">
    {children}
  </p>
);

function ReadyCard({ run }: { run: Run }) {
  const [audio, setAudio] = usePref('audio', true);
  const [mic, setMic] = usePref('mic', false);
  const [camera, setCamera] = usePref('camera', false);
  const [micAllowed, setMicAllowed] = useState(false);
  const [cameraAllowed, setCameraAllowed] = useState(false);
  useEffect(() => {
    void granted('microphone').then(setMicAllowed);
    void granted('camera').then(setCameraAllowed);
  }, []);
  // On means chosen and allowed, as on the toolbar. Not yet allowed: ask; it is switched on if
  // Chrome says yes.
  const micOn = mic && micAllowed;
  const cameraOn = camera && cameraAllowed;
  const toggle = async (device: 'mic' | 'camera', on: boolean) => {
    const ok = await granted(device === 'mic' ? 'microphone' : 'camera');
    if (on && !ok) void openPermissionWindow(device).finally(() => window.close());
    else (device === 'mic' ? setMic : setCamera)(on);
  };

  const [source, setSourceState] = useState<Source>(() => {
    const saved = localStorage.getItem('cuecast:source');
    return SOURCES.find((o) => o.value === saved)?.value ?? 'tab';
  });
  const setSource = (v: Source) => {
    localStorage.setItem('cuecast:source', v);
    setSourceState(v);
  };
  const [quality, setQualityState] = useState(() => toQuality(choice('resolution'), choice('fps')));
  const setQuality = (resolution: Resolution, frameRate: FrameRate) => {
    localStorage.setItem('cuecast:pref:resolution', resolution);
    localStorage.setItem('cuecast:pref:fps', String(frameRate));
    setQualityState({ resolution, frameRate });
  };

  const record = () =>
    run(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await call({
        target: 'background',
        type: 'record',
        source,
        audio,
        mic: micOn,
        camera: cameraOn,
        quality,
        ...(tab?.id ? { tabId: tab.id } : {}),
      });
    });

  return (
    <div className={card}>
      <div aria-hidden="true" className="flex h-14 items-center gap-[3px]">
        {IDLE_WAVE.map((h, i) => (
          <i key={i} style={{ height: h }} className="min-w-[2px] flex-1 rounded-full bg-ink/22" />
        ))}
      </div>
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
        <PopMenu
          label="What to record"
          align="left"
          buttonClassName={ON}
          icon={SOURCES.find((o) => o.value === source)?.icon}
        >
          <Heading>What to record</Heading>
          {SOURCES.map((o) => (
            <Option
              key={o.value}
              label={o.label}
              icon={o.icon}
              checked={o.value === source}
              onSelect={() => setSource(o.value)}
            />
          ))}
        </PopMenu>
        <div className="flex items-center gap-1.5">
          <Toggle label="Tab and system audio" on={audio} onClick={() => setAudio(!audio)}>
            {audio ? (
              <SpeakerIcon width={16} height={16} />
            ) : (
              <SpeakerOffIcon width={16} height={16} />
            )}
          </Toggle>
          <Toggle label="Microphone" on={micOn} onClick={() => void toggle('mic', !micOn)}>
            {micOn ? <MicIcon width={16} height={16} /> : <MicOffIcon width={16} height={16} />}
          </Toggle>
          <Toggle label="Camera" on={cameraOn} onClick={() => void toggle('camera', !cameraOn)}>
            {cameraOn ? (
              <CameraIcon width={16} height={16} />
            ) : (
              <CameraOffIcon width={16} height={16} />
            )}
          </Toggle>
        </div>
        <PopMenu
          label="Video quality"
          align="right"
          buttonClassName={PILL}
          icon={<SlidersIcon width={16} height={16} />}
        >
          <Heading>Resolution</Heading>
          {RESOLUTIONS.map((r) => (
            <Option
              key={r}
              label={resolutionLabel(r)}
              checked={r === quality.resolution}
              onSelect={() => setQuality(r, quality.frameRate)}
            />
          ))}
          <Heading>Frame rate</Heading>
          {FRAME_RATES.map((f) => (
            <Option
              key={f}
              label={`${f} fps`}
              checked={f === quality.frameRate}
              onSelect={() => setQuality(quality.resolution, f)}
            />
          ))}
        </PopMenu>
      </div>
      <div className="grid grid-cols-3 items-start justify-items-center">
        <Labeled caption="Marker">
          <Round label="Add marker" disabled>
            <MarkerIcon width={20} height={20} />
          </Round>
        </Labeled>
        <Labeled caption="Record">
          <button
            type="button"
            aria-label="Start recording"
            title="Start recording"
            onClick={() => void record()}
            className="grid h-16 w-16 place-items-center rounded-full bg-[#E0523F] text-white shadow-[0_8px_20px_rgb(224_82_63/0.35)] hover:brightness-110"
          >
            <span className="h-3.5 w-3.5 rounded-full bg-white" aria-hidden="true" />
          </button>
        </Labeled>
        <Labeled caption="Stop">
          <Round label="Stop" disabled>
            <StopIcon width={18} height={18} />
          </Round>
        </Labeled>
      </div>
    </div>
  );
}

const send = (
  run: Run,
  type: 'rec.pause' | 'rec.resume' | 'rec.marker' | 'rec.stop' | 'rec.discard',
) => run(() => call({ target: 'offscreen', type }));

/** While recording on a page the toolbar can't go on: the same card, with the buttons live. */
function LiveCard({ state, run }: { state: ExtState; run: Run }) {
  const paused = state.recording === 'paused';
  return (
    <div className={card}>
      {state.agent && (
        <p className="rounded-xl bg-raised px-3 py-2 text-xs text-muted">
          <span className="font-medium text-ink">
            {agentLabel(state.agent)} started this recording.
          </span>{' '}
          You can pause or stop it any time.
        </p>
      )}
      <div aria-hidden="true" className="flex h-14 items-center gap-[3px]">
        {IDLE_WAVE.map((h, i) => (
          <i key={i} style={{ height: h }} className="min-w-[2px] flex-1 rounded-full bg-ink/22" />
        ))}
      </div>
      <div className="flex h-10 items-center gap-3">
        <span
          className={cx('h-2.5 w-2.5 rounded-full bg-[#E0523F]', !paused && 'animate-pulse')}
          aria-hidden="true"
        />
        <span className="text-[32px] font-light leading-none tracking-[-0.02em] tabular-nums">
          {formatDuration(state.elapsedMs)}
        </span>
        <p className="ml-auto text-right font-mono text-[10px] uppercase leading-relaxed tracking-[0.14em] text-muted">
          {paused ? 'Paused' : 'Recording'}
        </p>
      </div>
      <div className="flex h-8 items-center">
        <button
          type="button"
          aria-label="Discard"
          title="Discard"
          onClick={() => {
            if (window.confirm('Discard this recording? Nothing will be saved.'))
              void send(run, 'rec.discard');
          }}
          className="grid h-8 w-8 place-items-center rounded-full bg-[#FBE9E6] text-[#C4432F] hover:brightness-95"
        >
          <TrashIcon width={15} height={15} />
        </button>
      </div>
      <div className="grid grid-cols-3 items-start justify-items-center">
        <Labeled caption="Marker">
          <Round label="Add marker" onClick={() => void send(run, 'rec.marker')}>
            <MarkerIcon width={20} height={20} />
          </Round>
        </Labeled>
        <Labeled caption={paused ? 'Resume' : 'Pause'}>
          <button
            type="button"
            aria-label={paused ? 'Resume' : 'Pause'}
            title={paused ? 'Resume' : 'Pause'}
            onClick={() => void send(run, paused ? 'rec.resume' : 'rec.pause')}
            className="grid h-16 w-16 place-items-center rounded-full bg-[#E0523F] text-white shadow-[0_8px_20px_rgb(224_82_63/0.35)] hover:brightness-110"
          >
            {paused ? <PlayIcon width={22} height={22} /> : <PauseIcon width={22} height={22} />}
          </button>
        </Labeled>
        <Labeled caption="Stop">
          <Round label="Stop and save" light onClick={() => void send(run, 'rec.stop')}>
            <StopIcon width={18} height={18} />
          </Round>
        </Labeled>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Popup />
  </StrictMode>,
);
