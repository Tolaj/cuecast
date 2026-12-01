import { Button, Logo } from '@cuecast/ui';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../ui/styles.css';

/**
 * The offscreen document records, but it is never visible, so Chrome can't show it a permission
 * prompt. This page asks once, in a small window of its own; the grant belongs to the extension's origin, so the
 * offscreen document can use the microphone or camera from then on.
 */
type Phase = 'asking' | 'granted' | 'denied';

/** `permission.html?need=camera` asks for the camera; otherwise the microphone. */
const camera = new URLSearchParams(location.search).get('need') === 'camera';
const TEXT = camera
  ? {
      name: 'camera',
      title: 'Camera',
      use: 'draw you in a corner of your recordings',
      stays: 'Video',
      without: 'they just won’t show you',
    }
  : {
      name: 'microphone',
      title: 'Microphone',
      use: 'record your voice',
      stays: 'Audio',
      without: 'they just won’t include your voice',
    };

async function ask(): Promise<Phase> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia(
      camera ? { video: true } : { audio: true },
    );
    for (const t of stream.getTracks()) t.stop();
    return 'granted';
  } catch {
    return 'denied';
  }
}

/** Tells the toolbar Chrome said yes, then gets out of the way. */
function finish() {
  void chrome.runtime
    .sendMessage({
      target: 'background',
      type: 'permission.granted',
      device: camera ? 'camera' : 'mic',
    })
    .catch(() => {})
    .finally(() => window.close());
}

function Permission() {
  const [phase, setPhase] = useState<Phase>('asking');

  useEffect(() => {
    let cancelled = false;
    void ask().then((p) => {
      if (cancelled) return;
      setPhase(p);
      if (p === 'granted') setTimeout(finish, 900);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    // Chrome's prompt covers the top left, so the words sit to its right.
    <main className="grid min-h-screen place-items-center bg-bg p-6 text-ink min-[880px]:justify-items-end">
      <div className="w-full max-w-md rounded-[28px] bg-surface p-8 shadow-[0_32px_80px_-24px_rgb(30_15_5/0.35)]">
        <Logo height={28} />
        {phase === 'asking' && (
          <>
            <h1 className="mt-6 text-xl font-semibold">Allow the {TEXT.name}</h1>
            <p className="mt-3 rounded-2xl bg-ink px-4 py-3 text-sm text-bg">
              <span aria-hidden="true">← </span>In Chrome’s box choose{' '}
              <strong>Allow while visiting the site</strong>
            </p>
            <p className="mt-3 text-sm text-muted">
              Not “Allow this time”: that ends as soon as this window closes.
            </p>
            <p className="mt-3 text-sm text-muted">
              This lets Cuecast {TEXT.use}. You only need to do it once. {TEXT.stays} stays on this
              device like the rest of your recordings.
            </p>
          </>
        )}
        {phase === 'granted' && (
          <>
            <h1 className="mt-6 text-xl font-semibold" role="status">
              {TEXT.title} allowed
            </h1>
            <p className="mt-2 text-sm text-muted">This window closes by itself.</p>
          </>
        )}
        {phase === 'denied' && (
          <>
            <h1 className="mt-6 text-xl font-semibold" role="alert">
              The {TEXT.name} is blocked
            </h1>
            <p className="mt-2 text-sm text-muted">
              Click the icon at the left of the address bar, set {TEXT.title} to{' '}
              <strong className="text-ink">Allow</strong>, then try again. Recordings still work
              without it; {TEXT.without}.
            </p>
            <Button
              variant="primary"
              className="mt-6"
              onClick={() => {
                setPhase('asking');
                void ask().then(setPhase);
              }}
            >
              Try again
            </Button>
          </>
        )}
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Permission />
  </StrictMode>,
);
