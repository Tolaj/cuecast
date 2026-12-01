import { formatDuration } from '@cuecast/core';
import { RECORDER_SIZE, RecorderWidget } from '@cuecast/ui';
import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { planResize, resizeFloating } from '../shared/float-size';
import { call, levelSchema } from '../shared/messages';
import { useExtState } from '../ui/hooks';
import '../ui/styles.css';

const FLOAT_HEIGHTS = { closed: RECORDER_SIZE.height, open: RECORDER_SIZE.openHeight };

/** Chrome's Document Picture-in-Picture: a small window that stays above every other window. */
interface DocumentPip {
  requestWindow(opts: {
    width: number;
    height: number;
    preferInitialWindowPlacement?: boolean;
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
  useEffect(() => {
    const onMessage = (raw: unknown) => {
      const msg = levelSchema.safeParse(raw);
      if (msg.success) level.current = msg.data.level;
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, []);
  const [growsDown, setGrowsDown] = useState(false);
  const down = useRef(false);
  const resize = async (open: boolean) => {
    if (!floating) return;
    const plan = planResize(floating, open, FLOAT_HEIGHTS, down.current);
    down.current = plan.down;
    setGrowsDown(plan.down);
    const tab = await chrome.tabs.getCurrent();
    if (tab?.id !== undefined) await resizeFloating(tab.id, plan);
  };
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
        growsDown={growsDown}
        onOpenChange={floating ? (open) => void resize(open) : undefined}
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
