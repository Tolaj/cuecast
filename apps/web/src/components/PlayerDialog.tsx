'use client';

import {
  downloadBlob,
  extFor,
  formatBytes,
  formatDuration,
  safeFilename,
  type StoredRecording,
} from '@cuecast/core';
import { Button, CloseIcon } from '@cuecast/ui';
import { useEffect, useRef } from 'react';
import { Player } from './Player';

export function PlayerDialog({
  recording,
  onClose,
}: {
  recording: StoredRecording;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby="player-title"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      className="m-auto w-[min(1100px,calc(100vw-48px))] max-w-none overflow-hidden rounded-[28px] bg-surface p-0 text-ink shadow-[0_32px_80px_-24px_rgb(30_15_5/0.45)] backdrop:bg-black/60"
    >
      <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
        <h2 id="player-title" className="truncate text-[15px] font-semibold">
          {recording.name}
        </h2>
        <span className="shrink-0 text-xs tabular-nums text-faint">
          {formatDuration(recording.durationMs)} · {formatBytes(recording.size)} ·{' '}
          {extFor(recording.mime).toUpperCase()}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <Button
            size="sm"
            className="text-sm"
            onClick={() =>
              downloadBlob(
                recording.blob,
                `${safeFilename(recording.name)}.${extFor(recording.mime)}`,
              )
            }
          >
            Download
          </Button>
          <button
            type="button"
            onClick={() => ref.current?.close()}
            className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-raised"
            aria-label="Close"
          >
            <CloseIcon />
          </button>
        </div>
      </div>
      <Player
        blob={recording.blob}
        markers={recording.markers}
        durationMs={recording.durationMs}
        autoPlay
        footer={
          <p className="mx-5 border-t border-line py-4 text-xs leading-relaxed text-muted first:border-t-0">
            Playing from this browser. Download to keep a copy elsewhere.
          </p>
        }
      />
    </dialog>
  );
}
