import { formatDuration } from '@cuecast/core';
import { Logo, MarkerIcon, PauseIcon, PlayIcon, cx } from '@cuecast/ui';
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

const iconButton =
  'grid h-9 w-9 shrink-0 place-items-center rounded-full border border-line hover:bg-raised';

/** Timer and recording controls. Rendered in this window, or in the floating one when pinned. */
function Controls({ floating, onPin }: { floating: boolean; onPin?: () => void }) {
  const state = useExtState();
  const paused = state.recording === 'paused';
  const live = state.recording === 'recording' || paused;
  return (
    <main
      className="flex h-screen flex-col justify-center gap-3 bg-surface px-4 text-ink"
      // The first click anywhere floats the controls above every window (Chrome only allows that
      // after a click). Stop and Discard end the recording, so they don't.
      onPointerDownCapture={(e) => {
        if (!floating && onPin && !(e.target as HTMLElement).closest('[data-no-pin]')) onPin();
      }}
    >
      <div className="flex items-center gap-2.5">
        <span
          className={cx(
            'h-2.5 w-2.5 shrink-0 rounded-full',
            paused ? 'bg-faint' : 'animate-rec-pulse bg-rec',
          )}
          aria-hidden="true"
        />
        <span className="text-[13px] font-semibold">
          {!live ? 'Saving…' : paused ? 'Paused' : 'Recording'}
        </span>
        <span className="font-mono text-[22px] font-medium leading-none tabular-nums">
          {formatDuration(state.elapsedMs)}
        </span>
        {!floating && onPin ? (
          <button
            type="button"
            onClick={onPin}
            title="Keep these controls above every window"
            className="ml-auto h-8 whitespace-nowrap rounded-full border border-line px-3 text-[12px] font-semibold hover:bg-raised"
          >
            Keep on top
          </button>
        ) : (
          <Logo height={14} className="ml-auto opacity-60" />
        )}
      </div>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-label={paused ? 'Resume' : 'Pause'}
          title={paused ? 'Resume' : 'Pause'}
          disabled={!live}
          onClick={() => send(paused ? 'rec.resume' : 'rec.pause')}
          className={iconButton}
        >
          {paused ? <PlayIcon /> : <PauseIcon />}
        </button>
        <button
          type="button"
          aria-label="Add marker"
          title="Add marker"
          disabled={!live}
          onClick={() => send('rec.marker')}
          className={iconButton}
        >
          <MarkerIcon />
        </button>
        <button
          type="button"
          disabled={!live}
          data-no-pin
          onClick={() => send('rec.stop')}
          className="h-9 whitespace-nowrap rounded-full bg-ink px-4 text-[13px] font-semibold text-bg hover:opacity-85"
        >
          Stop and save
        </button>
        <button
          type="button"
          disabled={!live}
          data-no-pin
          onClick={() => {
            if (window.confirm('Discard this recording? Nothing will be saved.')) {
              send('rec.discard');
            }
          }}
          className="h-9 whitespace-nowrap rounded-full px-2.5 text-[13px] font-medium text-muted hover:text-ink"
        >
          Discard
        </button>
      </div>
      {state.markers.length > 0 && (
        <p className="truncate text-[12px] text-muted">
          {state.markers.length} {state.markers.length === 1 ? 'marker' : 'markers'} · last:{' '}
          {state.markers[state.markers.length - 1]!.label}
        </p>
      )}
    </main>
  );
}

let pinning = false;

function App() {
  const [pinned, setPinned] = useState(false);

  /** Moves the controls into an always-on-top window and tucks this one away. */
  const pin = async () => {
    if (!pipApi || pinning || pipApi.window) return;
    pinning = true;
    const pip = await pipApi.requestWindow({ width: 380, height: 140 }).finally(() => {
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
    root.render(<Controls floating />);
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
      <main className="grid h-screen place-items-center bg-surface px-4 text-center text-[13px] text-muted">
        The controls are floating on top of your windows.
      </main>
    );
  }
  return <Controls floating={false} onPin={pipApi ? () => void pin() : undefined} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
