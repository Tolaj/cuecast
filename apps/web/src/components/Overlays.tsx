'use client';

import { StatusDot } from '@cuecast/ui';
import Link from 'next/link';
import { useEffect } from 'react';
import { useSender } from '@/lib/sender';
import { dismissToast, useToasts } from '@/lib/toast';

/** Persistent pill while this tab hosts links, plus a leave-page warning. */
export function SharingIndicator({ recording }: { recording: boolean }) {
  const { statuses, leader } = useSender();
  const count = Object.values(statuses).filter((s) => s.hosted).length;

  useEffect(() => {
    if (!count && !recording) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [count, recording]);

  if (!count || !leader) return null;
  return (
    <div
      role="status"
      className="fixed bottom-5 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-full border border-line bg-surface text-ink py-2 pl-4 pr-2 text-sm shadow-lg shadow-black/5"
    >
      <StatusDot tone="ok" pulse />
      <span>
        <span className="font-medium">
          Sharing {count} {count === 1 ? 'link' : 'links'}.
        </span>{' '}
        <span className="text-muted">Keep a Cuecast tab open so viewers can receive them.</span>
      </span>
      <Link
        href="/dashboard"
        className="rounded-full px-3 py-1 text-xs font-medium text-muted hover:bg-raised hover:text-ink"
      >
        Manage
      </Link>
    </div>
  );
}

export function Toasts() {
  const toasts = useToasts();
  return (
    <div
      className="pointer-events-none fixed right-5 top-20 z-40 flex flex-col items-end gap-2"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.tone === 'error' ? 'alert' : 'status'}
          className="pointer-events-auto flex max-w-sm items-center gap-3 rounded-full border border-line bg-surface text-ink py-2 pl-4 pr-2 text-sm shadow-lg shadow-black/5"
        >
          <StatusDot tone={t.tone === 'error' ? 'danger' : t.tone === 'warn' ? 'warn' : 'ok'} />
          <span>{t.text}</span>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            className="rounded-full px-2.5 py-1 text-xs font-medium text-muted hover:bg-raised hover:text-ink"
          >
            Dismiss
          </button>
        </div>
      ))}
    </div>
  );
}
