'use client';

import { formatDuration, type CaptureSource } from '@cuecast/core';
import {
  Button,
  Card,
  Kbd,
  MarkerIcon,
  PauseIcon,
  PlayIcon,
  ScreenIcon,
  Switch,
  TabIcon,
  WindowIcon,
  cx,
} from '@cuecast/ui';
import { useEffect, useState, type ComponentType, type SVGProps } from 'react';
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
    <Card className="p-8">
      <h1 className="text-2xl font-semibold tracking-tight">New recording</h1>
      <p className="mt-1.5 text-sm text-muted">Saved in this browser. Nothing is uploaded.</p>

      {!recorder.supported && (
        <p role="alert" className="mt-6 rounded-ctl border border-line bg-raised px-4 py-3 text-sm">
          Screen recording isn&apos;t available in this browser. Use Chrome, Edge or Firefox on a
          computer. You can still watch shared links here.
        </p>
      )}

      <fieldset className="mt-7">
        <legend className="mb-2.5 text-xs font-medium uppercase tracking-wider text-faint">
          Record
        </legend>
        <div
          className="inline-flex rounded-ctl border border-line bg-raised p-1 text-sm"
          role="radiogroup"
          aria-label="What to record"
        >
          {SOURCES.map(({ value, label, Icon }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={source === value}
              onClick={() => setSource(value)}
              className={cx(
                'flex items-center gap-2 rounded-lg px-4 py-2',
                source === value ? 'bg-surface font-medium shadow-sm' : 'text-muted hover:text-ink',
              )}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="mt-6 flex flex-wrap gap-3">
        <ToggleRow
          label="Tab and system audio"
          hint="What you hear"
          checked={systemAudio}
          onChange={setSystemAudio}
        />
        <ToggleRow label="Microphone" hint="Your voice, mixed in" checked={mic} onChange={setMic} />
      </div>

      <div className="mt-8 flex flex-wrap items-center gap-4">
        <Button
          variant="primary"
          size="lg"
          disabled={!recorder.supported || starting}
          onClick={async () => {
            setStarting(true);
            await recorder.start({ source, systemAudio, mic });
            setStarting(false);
          }}
        >
          <span
            className="h-3 w-3 rounded-full bg-accent-ink/90 ring-4 ring-accent-ink/25"
            aria-hidden="true"
          />
          Start recording
        </Button>
        <p className="text-sm text-muted">You&apos;ll pick exactly what to share next.</p>
      </div>
    </Card>
  );
}

function ToggleRow(props: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-3 rounded-ctl border border-line px-4 py-3 text-sm">
      <Switch checked={props.checked} onChange={props.onChange} label={props.label} />
      <span>
        <span className="block font-medium">{props.label}</span>
        <span className="text-xs text-muted">{props.hint}</span>
      </span>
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
      <Card className="p-8">
        <div className="flex items-center justify-between">
          <span
            className={cx(
              'inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold tracking-wider',
              paused ? 'bg-raised text-muted' : 'bg-accent-soft text-accent',
            )}
          >
            <span
              className={cx(
                'h-2 w-2 rounded-full',
                paused ? 'bg-faint' : 'animate-rec-pulse bg-accent',
              )}
            />
            {paused ? 'PAUSED' : 'REC'}
          </span>
        </div>
        <div
          className="mt-8 font-mono text-[72px] font-medium leading-none tracking-tight tabular-nums"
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
          <span className="font-mono text-xs text-muted">{recorder.markers.length}</span>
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
                  'flex gap-3 rounded-lg px-2 py-2',
                  i === recorder.markers.length - 1 && 'bg-accent-soft',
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
          className="mt-4 flex gap-2 border-t border-line pt-4"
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
            className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-sm placeholder:text-faint"
          />
          <Button type="submit" variant="ink" size="sm" className="px-3 text-sm">
            Add
          </Button>
        </form>
      </Card>
    </div>
  );
}
