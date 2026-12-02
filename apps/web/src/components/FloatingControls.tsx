'use client';

import { formatDuration } from '@cuecast/core';
import {
  FloatIcon,
  MoveIcon,
  NO_SOUND_WARNING,
  RECORDER_SIZE,
  RecorderWidget,
  cx,
  type RecorderWidgetProps,
} from '@cuecast/ui';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { audioLevel, liveCameraTrack, liveScreenTrack } from '@/lib/recording';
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
  want.width = RECORDER_SIZE.width;
  want.height = RECORDER_SIZE.openHeight;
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
  root.render(<FloatingBar win={win} />);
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
 * Whether you are away from the tab that is recording, as the extension works it out: on another
 * tab or app. Clicking the floating window itself says nothing about where you are.
 */
function useAway(win: Window): boolean {
  const [away, setAway] = useState(false);
  useEffect(() => {
    let inFloat = false;
    const look = () => {
      if (!inFloat) setAway(document.hidden || !document.hasFocus());
    };
    const enter = () => (inFloat = true);
    const leave = () => {
      inFloat = false;
      setTimeout(look, 0);
    };
    win.addEventListener('focus', enter);
    win.addEventListener('blur', leave);
    document.addEventListener('visibilitychange', look);
    window.addEventListener('focus', look);
    window.addEventListener('blur', look);
    look();
    return () => {
      win.removeEventListener('focus', enter);
      win.removeEventListener('blur', leave);
      document.removeEventListener('visibilitychange', look);
      window.removeEventListener('focus', look);
      window.removeEventListener('blur', look);
    };
  }, [win]);
  return away;
}

/**
 * What the floating window shows. It closes itself when the recording ends. Away from the tab
 * that is recording (which shows your camera itself), "Move camera" opens a frame with the
 * recorded screen in small and your camera on it. A web page can resize this window only in a
 * click, so it takes a button rather than pointing.
 */
function FloatingBar({ win }: { win: Window }) {
  const widget = useWidget();
  const recorder = useRecorder();
  const away = useAway(win);
  const [moving, setMoving] = useState(false);
  // Closes when the recording ends, or when nothing was chosen to share.
  useEffect(() => {
    if (!widget) closeFloating();
  }, [widget]);
  if (!widget) return null;

  const { picture, sources } = recorder;
  const screen = liveScreenTrack();
  const camera = liveCameraTrack();
  const movable = sources.camera === true && !!picture && !!screen && !!camera;
  /** Must run in the click itself: that is what lets the page resize the window. */
  const show = (frame: boolean) => {
    const by = frame ? RECORDER_SIZE.cameraHeight : -RECORDER_SIZE.cameraHeight;
    try {
      win.resizeBy(0, by);
    } catch {
      return;
    }
    want.height += by;
    setMoving(frame);
  };

  return (
    <div
      // The camera went off from elsewhere: the next click here takes the empty space back.
      onClickCapture={() => {
        if (moving && !movable) show(false);
      }}
    >
      <RecorderWidget
        {...widget}
        alwaysOpen
        className="h-screen"
        onSource={(source, on) => {
          if (source === 'camera' && !on && moving) show(false);
          return widget.onSource?.(source, on);
        }}
        extra={
          movable && (away || moving) ? (
            <button
              type="button"
              aria-label="Move camera"
              aria-pressed={moving}
              title="Move camera"
              onClick={() => show(!moving)}
              className={cx(
                'grid h-7 w-7 shrink-0 place-items-center rounded-full hover:bg-ink/20',
                moving ? 'bg-ink text-bg hover:bg-ink' : 'text-muted hover:text-ink',
              )}
            >
              <MoveIcon width={16} height={16} />
            </button>
          ) : undefined
        }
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
