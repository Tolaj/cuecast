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
          <span className="mx-auto block h-3 w-0.5 rounded bg-white" />
        </button>
      ))}
    </div>
  );
}

/** The chapters as a list of rows; the one being played is outlined. Renders nothing without markers. */
export function Chapters({
  markers,
  currentMs,
  onSeek,
}: {
  markers: Marker[];
  currentMs: number;
  onSeek: (ms: number) => void;
}) {
  if (!markers.length) return null;
  const activeIndex = markers.reduce((acc, m, i) => (m.atMs <= currentMs ? i : acc), -1);
  return (
    <section aria-labelledby="chapters-title">
      <h2 id="chapters-title" className="mb-4 text-2xl font-bold">
        Chapters
      </h2>
      <ol className="space-y-2.5">
        {markers.map((m, i) => (
          <li key={`${m.atMs}-${i}`}>
            <button
              type="button"
              aria-current={i === activeIndex ? 'true' : undefined}
              onClick={() => onSeek(m.atMs)}
              className={cx(
                'flex w-full items-center gap-4 rounded-[18px] border px-5 py-4 text-left hover:bg-raised',
                i === activeIndex ? 'border-ink' : 'border-line',
              )}
            >
              <span className="w-12 shrink-0 font-mono text-faint">{formatDuration(m.atMs)}</span>
              <span className="font-semibold">{m.label}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
