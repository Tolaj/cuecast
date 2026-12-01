import { BOTTOM_LEFT, formatDuration, type BubblePosition } from '@cuecast/core';
import { RECORDER_SIZE, RecorderWidget } from '@cuecast/ui';
import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CONTROLS_WINDOW, planResize, resizeFloating } from '../shared/float-size';
import { call, frameSchema, levelSchema, screenSchema } from '../shared/messages';
import { receiveCamera } from '../shared/camera-feed';
import { drawFrame } from '../toolbar/CameraPreview';
import { LiveCamera } from '../toolbar/LiveCamera';
import { useExtState } from '../ui/hooks';
import '../ui/styles.css';

/** How often to ask again for pictures while they are shown. */
const PICTURES_AGAIN_MS = 2_000;
/** How long after a drag the extension's own idea of the camera's place is ignored. */
const SETTLES_MS = 600;

/** Chrome's Document Picture-in-Picture: a small window that stays above every other window. */
interface DocumentPip {
  requestWindow(opts: {
    width: number;
    height: number;
    preferInitialWindowPlacement?: boolean;
    disallowReturnToOpener?: boolean;
  }): Promise<Window>;
  window: Window | null;
}
const pipApi = (window as unknown as { documentPictureInPicture?: DocumentPip })
  .documentPictureInPicture;

const send = (type: 'rec.pause' | 'rec.resume' | 'rec.marker' | 'rec.stop' | 'rec.discard') =>
  void call({ target: 'offscreen', type }).catch(() => {});

/**
 * The shared recording widget, fed by the extension's recorder. `floating` is the always-on-top
 * window it is shown in, once there is one.
 */
function Controls({ onFirstClick, floating }: { onFirstClick?: () => void; floating?: Window }) {
  const s = useExtState();
  const level = useRef(0);
  const face = useRef<HTMLCanvasElement>(null);
  const screen = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const onMessage = (raw: unknown) => {
      const msg = levelSchema.safeParse(raw);
      if (msg.success) level.current = msg.data.level;
      const frame = frameSchema.safeParse(raw);
      if (frame.success && face.current) void drawFrame([face.current], frame.data.data);
      const shot = screenSchema.safeParse(raw);
      if (shot.success && screen.current) void drawFrame([screen.current], shot.data.data);
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, []);
  const live = s.recording === 'recording' || s.recording === 'paused';
  const camera = live && s.sources?.camera === true;
  const [position, setPosition] = useState<BubblePosition>(BOTTOM_LEFT);
  const movedAt = useRef(0);
  useEffect(() => {
    if (s.cameraPosition && Date.now() - movedAt.current > SETTLES_MS)
      setPosition(s.cameraPosition);
  }, [s.cameraPosition]);
  const move = (to: BubblePosition) => {
    movedAt.current = Date.now();
    // Dragging says where, never how large.
    const next = { ...position, x: to.x, y: to.y };
    setPosition(next);
    void call({ target: 'offscreen', type: 'camera.position', position: next }).catch(() => {});
  };

  const [open, setOpen] = useState(false);
  const [pointed, setPointed] = useState(false);
  // The separate window shows everything all the time; floating, the frame comes when pointed at.
  const showFrame = camera && (pointed || !floating);
  const [stream, setStream] = useState<MediaStream | null>(null);
  useEffect(() => {
    if (!showFrame) return;
    const stop = receiveCamera(
      {
        offer: (id, offer) =>
          call<string>({ target: 'offscreen', type: 'camera.feed', id, offer }).catch(() => null),
        stop: (id) =>
          void call({ target: 'offscreen', type: 'camera.feed.stop', id }).catch(() => {}),
      },
      setStream,
    );
    return () => {
      stop();
      setStream(null);
    };
  }, [showFrame]);
  useEffect(() => {
    if (!showFrame) return;
    const ask = () => {
      // Still pictures of you only where there is no live video.
      if (!stream) void call({ target: 'offscreen', type: 'face.watch' }).catch(() => {});
      void call({ target: 'offscreen', type: 'screen.preview' }).catch(() => {});
    };
    const clock = floating ?? window;
    ask();
    const t = clock.setInterval(ask, PICTURES_AGAIN_MS);
    return () => clock.clearInterval(t);
  }, [showFrame, floating, stream]);
  const [growsDown, setGrowsDown] = useState(false);
  const down = useRef(false);
  /** The window has been resized for the camera, so it has to be put back without it. */
  const grown = useRef(false);
  useEffect(() => {
    const frame = showFrame ? RECORDER_SIZE.cameraHeight : 0;
    void (async () => {
      if (!floating) {
        // The separate window: only the camera's frame changes its height.
        if (!showFrame && !grown.current) return;
        grown.current = showFrame;
        const own = await chrome.windows.getCurrent();
        if (own.id !== undefined)
          await chrome.windows.update(own.id, { height: CONTROLS_WINDOW.height + frame });
        return;
      }
      const smallest = RECORDER_SIZE.height;
      const height = (open ? RECORDER_SIZE.openHeight : smallest) + frame;
      const plan = planResize(floating, height, smallest, down.current);
      down.current = plan.down;
      setGrowsDown(plan.down);
      const tab = await chrome.tabs.getCurrent();
      if (tab?.id !== undefined) await resizeFloating(tab.id, plan);
    })().catch(() => {});
  }, [floating, open, showFrame]);
  const state =
    s.recording === 'recording' || s.recording === 'paused'
      ? s.recording
      : s.recording === 'starting'
        ? 'starting'
        : 'saving';
  return (
    <div
      className="on-black h-screen bg-surface"
      // The first click anywhere floats the controls above every window (Chrome only allows that
      // after a click). Stop and Discard end the recording, so they don't.
      onPointerDownCapture={(e) => {
        if (onFirstClick && !(e.target as HTMLElement).closest('[data-no-pin]')) onFirstClick();
      }}
    >
      <RecorderWidget
        state={state}
        time={formatDuration(s.elapsedMs)}
        onPause={() => send('rec.pause')}
        onResume={() => send('rec.resume')}
        onMarker={() => send('rec.marker')}
        onDiscard={() => send('rec.discard')}
        onStop={() => send('rec.stop')}
        getLevel={() => level.current}
        sources={s.sources}
        onSource={(source, on) =>
          call({ target: 'offscreen', type: 'rec.source', source, on }).then(
            () => true,
            () => false,
          )
        }
        // The separate controls window keeps one size, so it shows everything.
        alwaysOpen={!floating}
        camera={
          camera
            ? {
                aspect: s.picture ? s.picture.width / s.picture.height : 16 / 10,
                position,
                size: position.size,
                onMove: move,
                picture: stream ? (
                  <LiveCamera stream={stream} className="-scale-x-100" onPlaying={() => {}} />
                ) : (
                  <canvas ref={face} width={480} height={480} />
                ),
                screen: <canvas ref={screen} width={448} height={280} />,
              }
            : undefined
        }
        growsDown={growsDown}
        onOpenChange={
          floating
            ? (nowOpen, nowPointed) => {
                setOpen(nowOpen);
                setPointed(nowPointed);
              }
            : undefined
        }
        className="h-screen"
      />
    </div>
  );
}

let pinning = false;

function App() {
  const [pinned, setPinned] = useState(false);

  /** Moves the controls into an always-on-top window and tucks this one away. */
  const pin = async () => {
    if (!pipApi || pinning || pipApi.window) return;
    pinning = true;
    const pip = await pipApi
      .requestWindow({
        width: RECORDER_SIZE.width,
        height: RECORDER_SIZE.height,
        preferInitialWindowPlacement: true,
        disallowReturnToOpener: true,
      })
      .finally(() => {
        pinning = false;
      });
    // Same styles; links get absolute URLs because the new window has no base URL.
    for (const node of document.head.querySelectorAll('style, link[rel="stylesheet"]')) {
      const copy = node.cloneNode(true) as HTMLElement;
      if (copy instanceof HTMLLinkElement) copy.href = (node as HTMLLinkElement).href;
      pip.document.head.append(copy);
    }
    const mount = pip.document.createElement('div');
    pip.document.body.style.margin = '0';
    pip.document.body.append(mount);
    const root = createRoot(mount);
    root.render(<Controls floating={pip} />);
    // Let the click that floated it finish here first (it may be Pause or Add marker).
    await new Promise((r) => setTimeout(r, 400));
    setPinned(true);
    const self = await chrome.windows.getCurrent();
    if (self.id !== undefined) await chrome.windows.update(self.id, { state: 'minimized' });
    pip.addEventListener('pagehide', () => {
      root.unmount();
      setPinned(false);
      if (self.id !== undefined)
        void chrome.windows.update(self.id, { state: 'normal' }).catch(() => {});
    });
  };

  if (pinned) {
    return (
      <main className="grid h-screen place-items-center bg-surface px-3 text-center text-xs text-muted">
        Floating on top.
      </main>
    );
  }
  return <Controls onFirstClick={pipApi ? () => void pin() : undefined} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
