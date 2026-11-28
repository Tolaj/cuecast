'use client';

import { cx } from '@cuecast/ui';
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
      className="fixed inset-x-4 bottom-4 z-30 flex items-center justify-between gap-4 rounded-3xl bg-ink sm:inset-x-auto sm:bottom-6 sm:left-1/2 sm:w-max sm:-translate-x-1/2 sm:rounded-full py-2 pl-5 pr-2 text-sm text-bg shadow-[0_16px_40px_-12px_rgb(40_20_10/0.45)]"
    >
      <span>
        <span className="font-medium">
          Sharing {count} {count === 1 ? 'link' : 'links'}.
        </span>{' '}
        <span className="opacity-70">Keep this tab open so viewers can watch.</span>
      </span>
      <Link
        href="/library"
        className="rounded-full bg-bg/15 px-3.5 py-1.5 text-xs font-medium hover:bg-bg/25"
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
          className={cx(
            'pointer-events-auto flex max-w-sm items-center gap-3 rounded-full py-2 pl-5 pr-2 text-sm shadow-[0_16px_40px_-12px_rgb(40_20_10/0.45)]',
            t.tone === 'error'
              ? 'bg-danger text-bg'
              : t.tone === 'warn'
                ? 'bg-warn text-bg'
                : 'bg-ink text-bg',
          )}
        >
          <span>{t.text}</span>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            className="rounded-full px-2.5 py-1 text-xs font-medium opacity-70 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      ))}
    </div>
  );
}
