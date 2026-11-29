'use client';

import { RecorderWidget } from '@cuecast/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { KeepOnTopButton, useWidget } from './FloatingControls';

/**
 * Recording controls that follow you around the site: the same small widget as the floating
 * window. The library page has the full recorder, so this only shows on other pages.
 */
export function MiniRecorder() {
  const widget = useWidget();
  const pathname = usePathname();
  if (!widget || widget.state === 'starting' || pathname === '/library') return null;

  return (
    <div className="fixed inset-x-3 top-3 z-40 flex items-center overflow-hidden rounded-full border border-line bg-surface shadow-[0_16px_40px_-16px_rgb(0_0_0/0.35)] sm:inset-x-auto sm:bottom-6 sm:right-6 sm:top-auto">
      <RecorderWidget {...widget} className="min-w-0 flex-1 sm:w-[236px] sm:flex-none" />
      <span className="h-5 w-px bg-line" aria-hidden="true" />
      <KeepOnTopButton className="ml-1 hidden h-7 border-0 px-2.5 text-xs sm:block" />
      <Link
        href="/library"
        className="mr-1.5 rounded-full px-2.5 py-1 text-xs font-medium text-muted hover:text-ink"
      >
        Open
      </Link>
    </div>
  );
}
