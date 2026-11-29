'use client';

import { formatDuration } from '@cuecast/core';
import { MarkerIcon, PauseIcon, PlayIcon, cx } from '@cuecast/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRecorder } from '@/lib/use-recorder';
import { KeepOnTopButton } from './FloatingControls';

const iconButton =
  'grid h-9 w-9 shrink-0 place-items-center rounded-full border border-line hover:bg-raised';

/**
 * Recording controls that follow you around the site. The library page has the full recorder, so
 * this only shows on other pages while a recording runs.
 */
export function MiniRecorder() {
  const recorder = useRecorder();
  const pathname = usePathname();
  const paused = recorder.state === 'paused';
  const live = recorder.state === 'recording' || paused;
  if (!live || pathname === '/library') return null;

  return (
    <div
      role="region"
      aria-label="Recording controls"
      className="fixed inset-x-3 top-3 z-40 flex items-center gap-2 rounded-full border border-line bg-surface py-1.5 pl-4 pr-1.5 shadow-[0_16px_40px_-16px_rgb(0_0_0/0.35)] sm:inset-x-auto sm:bottom-6 sm:right-6 sm:top-auto"
    >
      <span
        className={cx(
          'h-2.5 w-2.5 shrink-0 rounded-full',
          paused ? 'bg-faint' : 'animate-rec-pulse bg-rec',
        )}
        aria-hidden="true"
      />
      <span className="sr-only">{paused ? 'Paused' : 'Recording'}</span>
      <span className="min-w-[3.25rem] font-mono text-sm font-medium tabular-nums">
        {formatDuration(recorder.elapsedMs)}
      </span>
      <Link
        href="/library"
        className="mr-auto rounded-full px-2 text-[13px] text-muted hover:text-ink"
      >
        <span className="hidden sm:inline">Open recorder</span>
        <span className="sm:hidden">Open</span>
      </Link>
      <button
        type="button"
        aria-label={paused ? 'Resume' : 'Pause'}
        title={paused ? 'Resume' : 'Pause'}
        onClick={paused ? recorder.resume : recorder.pause}
        className={iconButton}
      >
        {paused ? <PlayIcon /> : <PauseIcon />}
      </button>
      <button
        type="button"
        aria-label="Add marker"
        title="Add marker"
        onClick={() => recorder.addMarker()}
        className={iconButton}
      >
        <MarkerIcon />
      </button>
      <KeepOnTopButton className="hidden sm:block" />
      <button
        type="button"
        onClick={recorder.stop}
        aria-label="Stop and save"
        className="h-9 shrink-0 rounded-full bg-ink px-4 text-[13px] font-semibold text-bg hover:opacity-85"
      >
        <span className="hidden sm:inline">Stop and save</span>
        <span className="sm:hidden">Stop</span>
      </button>
    </div>
  );
}
