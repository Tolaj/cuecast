import { formatDuration } from '@cuecast/core';
import { RecorderWidget } from '@cuecast/ui';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { call } from '../shared/messages';
import { useExtState } from '../ui/hooks';
import '../ui/styles.css';

/** Chrome's Document Picture-in-Picture: a small window that stays above every other window. */
interface DocumentPip {
  requestWindow(opts: { width: number; height: number }): Promise<Window>;
  window: Window | null;
}
const pipApi = (window as unknown as { documentPictureInPicture?: DocumentPip })
  .documentPictureInPicture;

const send = (type: 'rec.pause' | 'rec.resume' | 'rec.marker' | 'rec.stop' | 'rec.discard') =>
  void call({ target: 'offscreen', type }).catch(() => {});

/** The shared recording widget, fed by the extension's recorder. */
function Controls({ onFirstClick }: { onFirstClick?: () => void }) {
  const s = useExtState();
  const state =
    s.recording === 'recording' || s.recording === 'paused'
      ? s.recording
      : s.recording === 'starting'
        ? 'starting'
        : 'saving';
  return (
    <div
      className="h-screen bg-surface"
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
    const pip = await pipApi.requestWindow({ width: 236, height: 40 }).finally(() => {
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
    root.render(<Controls />);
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
