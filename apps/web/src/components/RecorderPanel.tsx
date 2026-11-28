'use client';

import { formatBytes, formatDuration, type CaptureSource } from '@cuecast/core';
import {
  Button,
  Card,
  Kbd,
  MarkerIcon,
  PauseIcon,
  PlayIcon,
  ScreenIcon,
  Skeleton,
  Spinner,
  Switch,
  TabIcon,
  WindowIcon,
  cx,
} from '@cuecast/ui';
import { useEffect, useState, type ComponentType, type SVGProps } from 'react';
import { useLibrary } from '@/lib/library';
import type { RecorderApi } from '@/lib/use-recorder';

const SOURCES: {
  value: CaptureSource;
  label: string;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
}[] = [
  { value: 'tab', label: 'A tab', Icon: TabIcon },
  { value: 'window', label: 'A window', Icon: WindowIcon },
  { value: 'screen', label: 'Entire screen', Icon: ScreenIcon },
];

export function RecorderPanel({ recorder }: { recorder: RecorderApi }) {
  const live = recorder.state !== 'idle' && recorder.state !== 'starting';
  return live ? <LivePanel recorder={recorder} /> : <IdlePanel recorder={recorder} />;
}

function IdlePanel({ recorder }: { recorder: RecorderApi }) {
  const [source, setSource] = useState<CaptureSource>('tab');
  const [systemAudio, setSystemAudio] = useState(true);
  const [mic, setMic] = useState(false);
  const [starting, setStarting] = useState(false);

  return (
    <div className="grid items-end gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-16">
      <div className="pb-2">
        <h1 className="text-[40px] font-semibold leading-[1.05] sm:text-[52px]">
          Record it yourself,
          <span className="block text-accent">or have your agent do it.</span>
        </h1>
        <p className="mt-5 max-w-md text-[17px] leading-relaxed text-muted">
          Same recorder, two ways in: the button on the right, or one sentence to Claude Code or
          Cursor. Either way, nothing is uploaded.
        </p>
        <OnThisComputer />
      </div>

      <div className="rounded-[28px] bg-surface p-3 shadow-[0_1px_0_rgb(0_0_0/0.04),0_24px_48px_-28px_rgb(60_30_10/0.25)]">
        {!recorder.supported && (
          <p role="alert" className="m-3 rounded-2xl bg-warn-soft px-4 py-3 text-sm text-warn">
            Screen recording isn&apos;t available in this browser. Use Chrome, Edge or Firefox on a
            computer. You can still watch shared links here.
          </p>
        )}
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="What to record">
          {SOURCES.map(({ value, label, Icon }) => {
            const on = source === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setSource(value)}
                className={cx(
                  'flex flex-col items-start gap-6 rounded-[20px] px-4 pb-4 pt-5 text-left transition',
                  on ? 'bg-ink text-bg' : 'bg-raised text-muted hover:text-ink',
                )}
              >
                <Icon width={22} height={22} />
                <span className="text-[15px] font-medium">{label}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-2 divide-y divide-line rounded-[20px] bg-raised/60 px-4">
          <ToggleRow
            label="Tab and system audio"
            hint="What you hear"
            checked={systemAudio}
            onChange={setSystemAudio}
          />
          <ToggleRow
            label="Microphone"
            hint="Your voice, mixed in"
            checked={mic}
            onChange={setMic}
          />
        </div>

        <div className="flex items-center gap-4 px-3 pb-3 pt-5">
          <Button
            variant="primary"
            size="lg"
            className="pl-3"
            disabled={!recorder.supported || starting}
            onClick={async () => {
              setStarting(true);
              await recorder.start({ source, systemAudio, mic });
              setStarting(false);
            }}
          >
            <span
              className="grid h-9 w-9 place-items-center rounded-full bg-accent-ink/20"
              aria-hidden="true"
            >
              {starting ? (
                <Spinner className="h-5 w-5" />
              ) : (
                <span className="h-3.5 w-3.5 rounded-full bg-accent-ink" />
              )}
            </span>
            Start recording
          </Button>
          <p className="text-sm leading-snug text-muted">You&apos;ll pick what to share next.</p>
        </div>
      </div>
    </div>
  );
}

/** The user's own numbers, which say more than a tagline. */
function OnThisComputer() {
  const { loaded, recordings } = useLibrary();
  if (!loaded) {
    return (
      <div className="mt-8 flex gap-8" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i}>
            <Skeleton className="h-7 w-14" />
            <Skeleton className="mt-2 h-3 w-16" />
          </div>
        ))}
      </div>
    );
  }
  const bytes = recordings.reduce((sum, r) => sum + r.size, 0);
  const minutes = Math.round(recordings.reduce((sum, r) => sum + r.durationMs, 0) / 60_000);
  const stats = [
    {
      value: String(recordings.length),
      label: recordings.length === 1 ? 'recording' : 'recordings',
    },
    { value: minutes < 1 && recordings.length ? '<1' : String(minutes), label: 'minutes' },
    { value: formatBytes(bytes), label: 'on this computer' },
    { value: '0 B', label: 'video uploaded' },
  ];
  return (
    <dl className="mt-8 flex flex-wrap gap-x-8 gap-y-4">
      {stats.map((s) => (
        <div key={s.label}>
          <dt className="sr-only">{s.label}</dt>
          <dd className="font-display text-2xl font-semibold tabular-nums">{s.value}</dd>
          <dd className="text-[13px] text-muted" aria-hidden="true">
            {s.label}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function ToggleRow(props: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3.5 text-sm">
      <span>
        <span className="block font-medium">{props.label}</span>
        <span className="text-[13px] text-muted">{props.hint}</span>
      </span>
      <Switch checked={props.checked} onChange={props.onChange} label={props.label} />
    </div>
  );
}

function LivePanel({ recorder }: { recorder: RecorderApi }) {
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
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <Card className="p-10">
        <div className="flex items-center justify-between">
          <span
            className={cx(
              'inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[13px] font-semibold',
              paused ? 'bg-raised text-muted' : 'bg-accent-soft text-accent',
            )}
          >
            <span
              className={cx(
                'h-2 w-2 rounded-full',
                paused ? 'bg-faint' : 'animate-rec-pulse bg-accent',
              )}
            />
            {paused ? 'Paused' : 'Recording'}
          </span>
        </div>
        <div
          className="mt-8 font-display text-[96px] font-medium leading-none tracking-[-0.04em] tabular-nums"
          data-testid="timer"
        >
          {formatDuration(recorder.elapsedMs)}
        </div>
        <div className="mt-10 flex flex-wrap items-center gap-3">
          {paused ? (
            <Button onClick={recorder.resume}>
              <PlayIcon />
              Resume
            </Button>
          ) : (
            <Button onClick={recorder.pause}>
              <PauseIcon />
              Pause
            </Button>
          )}
          <Button onClick={() => recorder.addMarker()}>
            <MarkerIcon />
            Add marker <Kbd>M</Kbd>
          </Button>
          <Button variant="primary" className="ml-auto" onClick={recorder.stop}>
            <span className="h-3 w-3 rounded-sm bg-accent-ink" aria-hidden="true" />
            Stop and save
          </Button>
        </div>
      </Card>

      <Card className="p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Markers</h2>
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
                  i === recorder.markers.length - 1 && 'bg-accent-soft',
                )}
              >
                <span className="w-11 shrink-0 text-xs leading-5 tabular-nums text-muted">
                  {formatDuration(m.atMs)}
                </span>
                {m.label}
              </li>
            ))}
          </ol>
        )}
        <form
          className="mt-4 flex gap-2 pt-2"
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
            className="min-w-0 flex-1 rounded-full bg-raised px-4 py-2 text-sm placeholder:text-faint"
          />
          <Button type="submit" variant="ink" size="sm" className="px-3 text-sm">
            Add
          </Button>
        </form>
      </Card>
    </div>
  );
}
