'use client';

import { useEffect, useState } from 'react';
import { cx } from './components';
import { MarkerIcon, PauseIcon, PlayIcon, StopIcon, TrashIcon } from './icons';

export interface RecorderWidgetProps {
  /** `starting`: the share picker is open. `saving`: stopped, the file is being written. */
  state: 'starting' | 'recording' | 'paused' | 'saving';
  /** Already formatted, e.g. "0:24". */
  time: string;
  onPause: () => void;
  onResume: () => void;
  onMarker: () => void;
  onDiscard: () => void;
  onStop: () => void;
  className?: string;
}

const round =
  'grid h-7 w-7 shrink-0 place-items-center rounded-full hover:bg-raised disabled:opacity-40';

/**
 * The small floating recording controls, the same on the website and in the extension: a dot and
 * the timer, then pause, marker, discard and stop. Discard asks once more on the button itself,
 * because a floating window can't show a confirm dialog.
 */
export function RecorderWidget(p: RecorderWidgetProps) {
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), 3000);
    return () => clearTimeout(t);
  }, [confirming]);
  const live = p.state === 'recording' || p.state === 'paused';
  const paused = p.state === 'paused';

  return (
    <div
      role="region"
      aria-label="Recording controls"
      className={cx('flex h-10 items-center gap-0.5 bg-surface pl-3 pr-1.5 text-ink', p.className)}
    >
      <span
        className={cx(
          'h-[7px] w-[7px] shrink-0 rounded-full',
          p.state === 'recording' ? 'animate-rec-pulse bg-rec' : 'bg-faint',
        )}
        aria-hidden="true"
      />
      <span className="sr-only">
        {p.state === 'starting'
          ? 'Choose what to share'
          : p.state === 'saving'
            ? 'Saving'
            : paused
              ? 'Paused'
              : 'Recording'}
      </span>
      <span
        className={cx(
          'ml-1.5 mr-auto whitespace-nowrap',
          live ? 'font-mono text-[13px] font-medium tabular-nums' : 'text-xs text-muted',
        )}
        aria-hidden={live ? undefined : true}
      >
        {p.state === 'starting' ? 'Choose…' : p.state === 'saving' ? 'Saving…' : p.time}
      </span>
      {confirming ? (
        <button
          type="button"
          data-no-pin
          onClick={() => {
            setConfirming(false);
            p.onDiscard();
          }}
          className="h-7 whitespace-nowrap rounded-full px-2.5 text-xs font-semibold text-danger hover:bg-raised"
        >
          Discard?
        </button>
      ) : (
        <>
          <button
            type="button"
            aria-label={paused ? 'Resume' : 'Pause'}
            title={paused ? 'Resume' : 'Pause'}
            disabled={!live}
            onClick={paused ? p.onResume : p.onPause}
            className={round}
          >
            {paused ? <PlayIcon width={14} height={14} /> : <PauseIcon width={14} height={14} />}
          </button>
          <button
            type="button"
            aria-label="Add marker"
            title="Add marker"
            disabled={!live}
            onClick={p.onMarker}
            className={round}
          >
            <MarkerIcon width={14} height={14} />
          </button>
          <button
            type="button"
            aria-label="Discard"
            title="Discard"
            disabled={!live}
            data-no-pin
            onClick={() => setConfirming(true)}
            className={cx(round, 'text-muted hover:text-ink')}
          >
            <TrashIcon width={14} height={14} />
          </button>
        </>
      )}
      <button
        type="button"
        aria-label="Stop and save"
        title="Stop and save"
        disabled={!live}
        data-no-pin
        onClick={p.onStop}
        className="ml-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-ink text-bg hover:opacity-85 disabled:opacity-40"
      >
        <StopIcon width={12} height={12} />
      </button>
    </div>
  );
}
