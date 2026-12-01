'use client';

import { formatDuration } from '@cuecast/core';
import {
  FloatIcon,
  NO_SOUND_WARNING,
  RECORDER_SIZE,
  RecorderWidget,
  cx,
  type RecorderWidgetProps,
} from '@cuecast/ui';
import { useEffect, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { audioLevel } from '@/lib/recording';
import { useRecorder } from '@/lib/use-recorder';

/** Chrome's Document Picture-in-Picture: a small window that stays above every other window. */
interface DocumentPip {
  requestWindow(opts: {
    width: number;
    height: number;
    preferInitialWindowPlacement?: boolean;
  }): Promise<Window>;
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
  // A web page can't resize this window as you point at it, so it holds both rows.
  const win = await api.requestWindow({
    width: 264,
    height: RECORDER_SIZE.openHeight,
    preferInitialWindowPlacement: true,
  });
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

/** The shared widget's props, from this tab's recorder. */
export function useWidget(): RecorderWidgetProps | null {
  const recorder = useRecorder();
  const s = recorder.state;
  if (s === 'idle') return null;
  return {
    state: s === 'starting' ? 'starting' : s === 'recording' || s === 'paused' ? s : 'saving',
    time: formatDuration(recorder.elapsedMs),
    getLevel: audioLevel,
    sources: recorder.sources,
    warning: recorder.soundMissing ? NO_SOUND_WARNING : undefined,
    onSource: recorder.setSource,
    onPause: recorder.pause,
    onResume: recorder.resume,
    onMarker: () => recorder.addMarker(),
    onDiscard: recorder.discard,
    onStop: recorder.stop,
  };
}

/** What the floating window shows. It closes itself when the recording ends. */
function FloatingBar() {
  const widget = useWidget();
  // Closes when the recording ends, or when nothing was chosen to share.
  useEffect(() => {
    if (!widget) closeFloating();
  }, [widget]);
  return widget ? <RecorderWidget {...widget} alwaysOpen className="h-screen" /> : null;
}

/**
 * "Keep on top": moves the controls into a floating window you can see from any tab or app.
 * Only in browsers with Document Picture-in-Picture (Chrome, Edge). `icon` is the small form,
 * for inside the recording widget.
 */
export function KeepOnTopButton({ className, icon }: { className?: string; icon?: boolean }) {
  const open = useFloatingOpen();
  if (!pipApi()) return null;
  const label = open ? 'Stop floating' : 'Keep on top';
  if (icon)
    return (
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={() => (open ? closeFloating() : void openFloating())}
        className={className}
      >
        <FloatIcon width={16} height={16} />
      </button>
    );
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
      {label}
    </button>
  );
}
