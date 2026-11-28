'use client';

import { formatDuration, type PendingSession } from '@cuecast/core';
import { Button } from '@cuecast/ui';
import { useEffect, useState } from 'react';
import { discardSession, findAbandoned, recoverSession } from '@/lib/recovery';
import { toast } from '@/lib/toast';

/** "We found an unfinished recording" — offers to save what a closed or crashed tab had written. */
export function RecoveryNotice() {
  const [sessions, setSessions] = useState<PendingSession[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void findAbandoned()
      .then(setSessions)
      .catch(() => {});
  }, []);

  const s = sessions[0];
  if (!s) return null;
  const drop = () => setSessions((list) => list.slice(1));

  return (
    <div
      role="alert"
      data-testid="recovery-notice"
      className="mb-6 flex flex-wrap items-start gap-4 rounded-card border border-warn/40 bg-warn-soft px-5 py-4"
    >
      <svg
        className="mt-0.5 h-5 w-5 shrink-0 text-warn"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
        <path d="M3 3v5h5" />
      </svg>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">We found an unfinished recording</p>
        <p className="mt-0.5 text-sm text-muted">
          A tab closed while recording on{' '}
          {new Date(s.startedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.
          About {formatDuration(s.elapsedMs)} was saved.
        </p>
      </div>
      <div className="flex gap-2">
        <Button
          variant="ghost"
          size="sm"
          className="text-sm"
          disabled={busy}
          onClick={async () => {
            if (!window.confirm('Discard this unfinished recording? This cannot be undone.'))
              return;
            setBusy(true);
            await discardSession(s).catch(() => {});
            setBusy(false);
            drop();
          }}
        >
          Discard
        </Button>
        <Button
          variant="ink"
          size="sm"
          className="text-sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const rec = await recoverSession(s);
              toast(rec ? 'Recovered and saved in this browser.' : 'Nothing could be recovered.');
            } catch (e) {
              toast(`Couldn't recover it: ${(e as Error).message}`, 'error');
            } finally {
              setBusy(false);
              drop();
            }
          }}
        >
          Save to library
        </Button>
      </div>
    </div>
  );
}
