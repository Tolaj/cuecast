'use client';

import { formatDuration } from '@cuecast/core';
import { MarkerIcon, PauseIcon, PlayIcon, cx } from '@cuecast/ui';
import { useEffect, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useRecorder } from '@/lib/use-recorder';

/** Chrome's Document Picture-in-Picture: a small window that stays above every other window. */
interface DocumentPip {
  requestWindow(opts: { width: number; height: number }): Promise<Window>;
}
const pipApi = (): DocumentPip | undefined =>
  typeof window === 'undefined'
    ? undefined
    : (window as unknown as { documentPictureInPicture?: DocumentPip }).documentPictureInPicture;

let floating: { win: Window; root: Root } | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  for (const l of listeners) l();
};

function closeFloating(): void {
  floating?.win.close();
}

/** Opens the recording controls in a small window that floats above every tab and app. */
export async function openFloating(): Promise<void> {
  const api = pipApi();
  if (!api || floating) return;
  const win = await api.requestWindow({ width: 420, height: 76 });
  // Same styles and fonts as the page. Links get absolute URLs: the new window has no base URL.
  for (const node of document.head.querySelectorAll('style, link[rel="stylesheet"]')) {
    const copy = node.cloneNode(true) as HTMLElement;
    if (copy instanceof HTMLLinkElement) copy.href = (node as HTMLLinkElement).href;
    win.document.head.append(copy);
  }
  win.document.documentElement.className = document.documentElement.className;
  win.document.title = 'Cuecast recording';
  win.document.body.style.margin = '0';
  const mount = win.document.createElement('div');
  win.document.body.append(mount);
  const root = createRoot(mount);
  root.render(<FloatingBar />);
  floating = { win, root };
  notify();
  win.addEventListener('pagehide', () => {
    root.unmount();
    floating = null;
    notify();
  });
}

function useFloatingOpen(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => !!floating,
    () => false,
  );
}

const iconButton =
  'grid h-9 w-9 shrink-0 place-items-center rounded-full border border-line hover:bg-raised';

/** What the floating window shows. It closes itself when the recording ends. */
function FloatingBar() {
  const recorder = useRecorder();
  const paused = recorder.state === 'paused';
  const starting = recorder.state === 'starting';
  const idle = recorder.state === 'idle';
  // Closes when the recording ends, or when nothing was chosen to share.
  useEffect(() => {
    if (idle) closeFloating();
  }, [idle]);
  return (
    <div className="flex h-screen items-center gap-2 bg-surface px-3 text-ink">
      <span
        className={cx(
          'h-2.5 w-2.5 shrink-0 rounded-full',
          paused ? 'bg-faint' : 'animate-rec-pulse bg-rec',
        )}
        aria-hidden="true"
      />
      <span className="sr-only">{paused ? 'Paused' : 'Recording'}</span>
      {starting ? (
        <span className="mr-auto text-[13px] text-muted">Choose what to share…</span>
      ) : (
        <span className="mr-auto font-mono text-base font-medium tabular-nums">
          {formatDuration(recorder.elapsedMs)}
        </span>
      )}
      <button
        type="button"
        aria-label={paused ? 'Resume' : 'Pause'}
        title={paused ? 'Resume' : 'Pause'}
        disabled={starting}
        onClick={paused ? recorder.resume : recorder.pause}
        className={iconButton}
      >
        {paused ? <PlayIcon /> : <PauseIcon />}
      </button>
      <button
        type="button"
        aria-label="Add marker"
        title="Add marker"
        disabled={starting}
        onClick={() => recorder.addMarker()}
        className={iconButton}
      >
        <MarkerIcon />
      </button>
      <button
        type="button"
        disabled={starting}
        onClick={recorder.stop}
        className="h-9 shrink-0 whitespace-nowrap rounded-full bg-ink px-4 text-[13px] font-semibold text-bg hover:opacity-85"
      >
        Stop and save
      </button>
    </div>
  );
}

/**
 * "Keep on top": moves the controls into a floating window you can see from any tab or app.
 * Only in browsers with Document Picture-in-Picture (Chrome, Edge).
 */
export function KeepOnTopButton({ className }: { className?: string }) {
  const open = useFloatingOpen();
  if (!pipApi()) return null;
  return (
    <button
      type="button"
      onClick={() => (open ? closeFloating() : void openFloating())}
      title="Keep the recording controls above every tab and app"
      className={cx(
        'h-9 shrink-0 whitespace-nowrap rounded-full border border-line px-3.5 text-[13px] font-semibold hover:bg-raised',
        className,
      )}
    >
      {open ? 'Stop floating' : 'Keep on top'}
    </button>
  );
}
