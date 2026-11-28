'use client';

import { formatDuration } from '@cuecast/core';
import type { Marker } from '@cuecast/protocol';
import { cx } from '@cuecast/ui';

/** Clickable marker ticks along the timeline. Sits under the native video controls. */
export function MarkerTrack({
  markers,
  durationMs,
  currentMs,
  onSeek,
}: {
  markers: Marker[];
  durationMs: number;
  currentMs: number;
  onSeek: (ms: number) => void;
}) {
  if (!markers.length || durationMs <= 0) return null;
  return (
    <div className="relative h-5" aria-label="Markers">
      <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-white/20" />
      <div
        className="absolute left-0 top-1/2 h-px -translate-y-1/2 bg-white/60"
        style={{ width: `${Math.min(100, (currentMs / durationMs) * 100)}%` }}
      />
      {markers.map((m, i) => (
        <button
          key={`${m.atMs}-${i}`}
          type="button"
          title={`${formatDuration(m.atMs)} · ${m.label}`}
          aria-label={`Jump to ${m.label} at ${formatDuration(m.atMs)}`}
          onClick={() => onSeek(m.atMs)}
          className="absolute top-1/2 h-5 w-3 -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${Math.min(100, (m.atMs / durationMs) * 100)}%` }}
        >
          <span className="mx-auto block h-3 w-0.5 rounded bg-[rgb(255_99_64)]" />
        </button>
      ))}
    </div>
  );
}

export function ChapterList({
  markers,
  currentMs,
  onSeek,
}: {
  markers: Marker[];
  currentMs: number;
  onSeek: (ms: number) => void;
}) {
  const activeIndex = markers.reduce((acc, m, i) => (m.atMs <= currentMs ? i : acc), -1);
  return (
    <ol className="px-2 pb-3 text-sm">
      {markers.map((m, i) => (
        <li key={`${m.atMs}-${i}`}>
          <button
            type="button"
            aria-current={i === activeIndex ? 'true' : undefined}
            onClick={() => onSeek(m.atMs)}
            className={cx(
              'flex w-full gap-3 rounded-lg px-3 py-2.5 text-left',
              i === activeIndex ? 'bg-raised font-medium' : 'hover:bg-raised',
            )}
          >
            <span
              className={cx(
                'w-10 shrink-0 text-xs leading-5 tabular-nums',
                i === activeIndex ? 'text-accent' : 'text-muted',
              )}
            >
              {formatDuration(m.atMs)}
            </span>
            {m.label}
          </button>
        </li>
      ))}
    </ol>
  );
}
