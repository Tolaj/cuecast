import { Button, Logo } from '@cuecast/ui';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../ui/styles.css';

/**
 * The offscreen document records, but it is never visible, so Chrome can't show it a permission
 * prompt. This page asks once from a real tab; the grant belongs to the extension's origin, so the
 * offscreen document can use the microphone from then on.
 */
type Phase = 'asking' | 'granted' | 'denied';

async function ask(): Promise<Phase> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const t of stream.getTracks()) t.stop();
    return 'granted';
  } catch {
    return 'denied';
  }
}

function Permission() {
  const [phase, setPhase] = useState<Phase>('asking');

  useEffect(() => {
    let cancelled = false;
    void ask().then((p) => {
      if (cancelled) return;
      setPhase(p);
      if (p === 'granted') setTimeout(() => window.close(), 1500);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="grid min-h-screen place-items-center bg-bg p-6 text-ink">
      <div className="w-full max-w-md rounded-[28px] bg-surface p-8 shadow-[0_32px_80px_-24px_rgb(30_15_5/0.35)]">
        <Logo height={28} />
        {phase === 'asking' && (
          <>
            <h1 className="mt-6 text-xl font-semibold">Allow the microphone</h1>
            <p className="mt-2 text-sm text-muted">
              Choose <strong className="text-ink">Allow</strong> in Chrome’s prompt so Cuecast can
              record your voice. You only need to do this once. Audio stays on this device like the
              rest of your recordings.
            </p>
          </>
        )}
        {phase === 'granted' && (
          <>
            <h1 className="mt-6 text-xl font-semibold" role="status">
              Microphone allowed
            </h1>
            <p className="mt-2 text-sm text-muted">
              You can close this tab and start recording from the Cuecast button.
            </p>
          </>
        )}
        {phase === 'denied' && (
          <>
            <h1 className="mt-6 text-xl font-semibold" role="alert">
              The microphone is blocked
            </h1>
            <p className="mt-2 text-sm text-muted">
              Click the icon at the left of the address bar, set Microphone to{' '}
              <strong className="text-ink">Allow</strong>, then try again. Recordings still work
              without it; they just won’t include your voice.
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
