'use client';

import {
  downloadBlob,
  extFor,
  formatBytes,
  formatDuration,
  safeFilename,
  type StoredRecording,
} from '@cuecast/core';
import { Button, CloseIcon, cx } from '@cuecast/ui';
import { useEffect, useRef } from 'react';
import { Player } from './Player';
import { useObjectUrl } from './useObjectUrl';

/**
 * Plays a recording in place of the grid: the chosen one large, the others in a column beside it,
 * so switching between recordings is one click.
 */
export function NowPlaying({
  recording,
  others,
  onSelect,
  onShare,
  onClose,
}: {
  recording: StoredRecording;
  others: StoredRecording[];
  onSelect: (rec: StoredRecording) => void;
  onShare: (rec: StoredRecording) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [recording.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <section
      ref={ref}
      aria-labelledby="now-playing-title"
      className={cx(
        'mt-8 grid scroll-mt-24 gap-8',
        others.length ? 'lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]' : 'max-w-[960px]',
      )}
      data-testid="now-playing"
    >
      <div>
        <div className="overflow-hidden rounded-[24px] bg-black">
          <Player
            key={recording.id}
            blob={recording.blob}
            markers={recording.markers}
            durationMs={recording.durationMs}
            autoPlay
          />
        </div>
        <div className="mt-5 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id="now-playing-title" className="truncate text-[28px] font-semibold leading-tight">
              {recording.name}
            </h2>
            <p className="mt-1 text-sm tabular-nums text-muted">
              {new Date(recording.createdAt).toLocaleDateString([], {
                month: 'short',
                day: 'numeric',
              })}{' '}
              · {formatDuration(recording.durationMs)} · {formatBytes(recording.size)}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ink" onClick={() => onShare(recording)}>
              Share
            </Button>
            <Button
              onClick={() =>
                downloadBlob(
                  recording.blob,
                  `${safeFilename(recording.name)}.${extFor(recording.mime)}`,
                )
              }
            >
              Download
            </Button>
            <Button variant="ghost" className="px-3" aria-label="Close player" onClick={onClose}>
              <CloseIcon />
            </Button>
          </div>
        </div>
      </div>

      {others.length > 0 && (
        <nav aria-label="Other recordings" className="flex flex-col gap-1">
          <p className="mb-2 font-display text-[15px] font-semibold">More recordings</p>
          {others.map((r) => (
            <OtherRecording key={r.id} rec={r} onSelect={() => onSelect(r)} />
          ))}
        </nav>
      )}
    </section>
  );
}

function OtherRecording({ rec, onSelect }: { rec: StoredRecording; onSelect: () => void }) {
  const thumb = useObjectUrl(rec.thumb);
  return (
    <button
      type="button"
      onClick={onSelect}
      className="-mx-2 flex items-center gap-3 rounded-2xl p-2 text-left transition hover:bg-surface"
    >
      <span
        className={cx(
          'relative aspect-video w-32 shrink-0 overflow-hidden rounded-xl',
          !thumb && 'thumb-placeholder',
        )}
      >
        {thumb && <img src={thumb} alt="" className="h-full w-full object-cover" />}
        <span className="absolute bottom-1.5 right-1.5 rounded-full bg-black/65 px-1.5 text-[11px] font-medium tabular-nums text-white">
          {formatDuration(rec.durationMs)}
        </span>
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[15px] font-medium">{rec.name}</span>
        <span className="text-[13px] tabular-nums text-faint">
          {new Date(rec.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' })} ·{' '}
          {formatBytes(rec.size)}
        </span>
      </span>
    </button>
  );
}
