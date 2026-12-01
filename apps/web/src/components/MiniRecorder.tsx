'use client';

import { OpenIcon, RecorderWidget } from '@cuecast/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { KeepOnTopButton, useWidget } from './FloatingControls';

const action =
  'h-7 w-7 shrink-0 place-items-center rounded-full text-muted transition duration-100 hover:scale-110 hover:bg-ink/20 hover:text-ink';

/**
 * Recording controls that follow you around the site: the same small widget as the floating
 * window, opening upwards when pointed at. The library page has the full recorder, so this only
 * shows on other pages.
 */
export function MiniRecorder() {
  const widget = useWidget();
  const pathname = usePathname();
  if (!widget || widget.state === 'starting' || pathname === '/library') return null;

  return (
    <div className="on-black fixed inset-x-3 top-3 z-40 overflow-hidden rounded-2xl shadow-[0_16px_40px_-14px_rgb(0_0_0/0.55)] ring-1 ring-line sm:inset-x-auto sm:bottom-6 sm:right-6 sm:top-auto sm:w-60">
      <RecorderWidget
        {...widget}
        extra={
          <>
            <Link
              href="/library"
              aria-label="Open the library"
              title="Open the library"
              className={`grid ${action}`}
            >
              <OpenIcon width={16} height={16} />
            </Link>
            <KeepOnTopButton icon className={`hidden sm:grid ${action}`} />
          </>
        }
      />
    </div>
  );
}
