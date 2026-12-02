'use client';

import { formatDuration, isCameraSupported } from '@cuecast/core';
import {
  FloatIcon,
  NO_SOUND_WARNING,
  RECORDER_SIZE,
  RecorderWidget,
  cx,
  type RecorderWidgetProps,
} from '@cuecast/ui';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { audioLevel, liveCameraTrack, liveScreenTrack } from '@/lib/recording';
import { loadPrefs } from '@/lib/recording-prefs';
import { useRecorder } from '@/lib/use-recorder';

/** Chrome's Document Picture-in-Picture: a small window that stays above every other window. */
interface DocumentPip {
  requestWindow(opts: {
    width: number;
    height: number;
    preferInitialWindowPlacement?: boolean;
    disallowReturnToOpener?: boolean;
  }): Promise<Window>;
}
const pipApi = (): DocumentPip | undefined =>
  typeof window === 'undefined'
    ? undefined
    : (window as unknown as { documentPictureInPicture?: DocumentPip }).documentPictureInPicture;

let floating: { win: Window; root: Root } | null = null;
/** The size the floating window keeps. Only the camera frame changes it, never a drag. */
const want = { width: RECORDER_SIZE.width, height: RECORDER_SIZE.openHeight };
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
  // Opens as tall as it will show: both rows, and the camera's frame when the camera is chosen.
  const frame = isCameraSupported() && loadPrefs().camera;
  want.width = RECORDER_SIZE.width;
  want.height = RECORDER_SIZE.openHeight + (frame ? RECORDER_SIZE.cameraHeight : 0);
  const win = await api.requestWindow({
    width: want.width,
    height: want.height,
    preferInitialWindowPlacement: true,
    // The title bar's "back to tab" button would only get in the way, as in the extension.
    disallowReturnToOpener: true,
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
  root.render(<FloatingBar win={win} framed={frame} />);
  // Fixed size: a drag of its edge is put back (a window may only be resized by a click, so this
  // works where the browser allows it).
  let settle: number | undefined;
  win.addEventListener('resize', () => {
    window.clearTimeout(settle);
    settle = window.setTimeout(() => {
      const by = { x: want.width - win.innerWidth, y: want.height - win.innerHeight };
      if (by.x || by.y)
        try {
          win.resizeBy(by.x, by.y);
        } catch {
          // Not allowed without a click.
        }
    }, 120);
  });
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

/** A live track as a video, in whichever window it is rendered. */
function Live({ track, className }: { track: MediaStreamTrack; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    v.srcObject = new MediaStream([track]);
    void v.play().catch(() => {});
    return () => {
      v.srcObject = null;
    };
  }, [track]);
  return <video ref={ref} muted playsInline aria-hidden="true" className={className} />;
}

/**
 * What the floating window shows. It closes itself when the recording ends. It is one fixed size:
 * both rows, and your camera's frame above them while the camera is on. A web page can resize
 * this window only on a click (the extension can on a hover), so the frame comes and goes with the
 * camera button's click, or with the first click here if the camera was switched on elsewhere.
 */
function FloatingBar({ win, framed }: { win: Window; framed: boolean }) {
  const widget = useWidget();
  const recorder = useRecorder();
  const [moving, setMoving] = useState(framed);
  // Closes when the recording ends, or when nothing was chosen to share.
  useEffect(() => {
    if (!widget) closeFloating();
  }, [widget]);

  const { picture, sources } = recorder;
  const screen = liveScreenTrack();
  const camera = liveCameraTrack();
  const movable = sources.camera === true && !!picture && !!screen && !!camera;
  /** Only works in a click: that is what lets the page resize the window. */
  const show = (frame: boolean): boolean => {
    const by = frame ? RECORDER_SIZE.cameraHeight : -RECORDER_SIZE.cameraHeight;
    try {
      win.resizeBy(0, by);
    } catch {
      return false;
    }
    want.height += by;
    setMoving(frame);
    return true;
  };
  // Right away where the browser allows it; otherwise the next click here does it.
  const cameraOn = sources.camera === true;
  const settled = !widget || moving === cameraOn;
  useEffect(() => {
    if (widget && moving !== cameraOn) show(cameraOn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widget, cameraOn, moving]);
  if (!widget) return null;

  return (
    <div
      onClickCapture={() => {
        if (!settled) show(cameraOn);
      }}
    >
      <RecorderWidget
        {...widget}
        alwaysOpen
        className="h-screen"
        onSource={(source, on) => {
          if (source === 'camera') {
            // This click can resize the window; the frame follows the camera.
            if (on !== moving) show(on);
          }
          return widget.onSource?.(source, on);
        }}
        camera={
          moving && movable
            ? {
                aspect: picture.width / picture.height,
                position: recorder.cameraPosition,
                size: recorder.cameraPosition.size,
                onMove: recorder.setCameraPosition,
                // Mirrored, as you're used to seeing yourself.
                picture: <Live track={camera} className="-scale-x-100" />,
                screen: <Live track={screen} className="object-cover" />,
              }
            : undefined
        }
      />
    </div>
  );
}

/**
 * "Keep on top" as a round icon button for the dark recorder: it lights up (`onClassName`) once
 * the controls float. Only in browsers with Document
 * Picture-in-Picture (Chrome, Edge).
 */
export function KeepOnTopPill({
  className,
  onClassName,
  children,
}: {
  className?: string;
  onClassName?: string;
  /** The icon. */
  children: ReactNode;
}) {
  const open = useFloatingOpen();
  if (!pipApi()) return null;
  return (
    <button
      type="button"
      aria-pressed={open}
      aria-label={open ? 'Stop floating' : 'Keep on top'}
      title={open ? 'Stop floating' : 'Keep the recording controls above every tab and app'}
      onClick={() => (open ? closeFloating() : void openFloating())}
      className={cx(className, open && onClassName)}
    >
      {children}
    </button>
  );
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
