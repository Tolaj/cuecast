'use client';

import { Button, Logo, Skeleton, Spinner } from '@cuecast/ui';
import { useEffect, useRef, useState } from 'react';
import { signInForTesting, signInWithGoogle } from '@/lib/session';
import { Modal } from './Modal';

const GOOGLE_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? '';
const TEST_LOGIN = process.env.NEXT_PUBLIC_TEST_LOGIN === '1';

interface GoogleId {
  initialize(cfg: {
    client_id: string;
    callback: (r: { credential: string }) => void;
    ux_mode?: string;
  }): void;
  renderButton(el: HTMLElement, opts: Record<string, string | number>): void;
}
declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } };
  }
}

let gisLoading: Promise<void> | null = null;

/** Loads Google Identity Services on demand. It's the only third-party script Cuecast uses. */
function loadGis(): Promise<void> {
  gisLoading ??= new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      gisLoading = null;
      reject(new Error('Could not load Google sign-in'));
    };
    document.head.append(s);
  });
  return gisLoading;
}

export function SignInDialog({
  onClose,
  onSignedIn,
}: {
  onClose: () => void;
  onSignedIn?: () => void;
}) {
  const buttonRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // False until Google's script has drawn its button.
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) return;
    let cancelled = false;
    loadGis()
      .then(() => {
        const gid = window.google?.accounts.id;
        if (cancelled || !gid || !buttonRef.current) return;
        gid.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: async ({ credential }) => {
            setBusy(true);
            try {
              await signInWithGoogle(credential);
              onSignedIn?.();
              onClose();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          },
        });
        gid.renderButton(buttonRef.current, {
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'pill',
          width: 356,
        });
        setReady(true);
      })
      .catch((e: Error) => setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [onClose, onSignedIn]);

  return (
    <Modal onClose={onClose} labelledBy="signin-title" className="w-[440px]">
      <div className="p-2">
        <div className="on-black rounded-[22px] bg-bg p-7">
          <Logo height={22} />
          <h2 id="signin-title" className="mt-7 text-4xl font-bold leading-[1.05]">
            Sign in to share.
          </h2>
          <p className="mt-2 leading-relaxed text-muted">
            Your links stay the same, and you can turn them off whenever you like.
          </p>
        </div>
        <div className="px-5 pb-3 pt-2">
          <dl className="text-sm">
            {[
              ['Your videos', 'stay on this computer'],
              ['Title, length, thumbnail', 'saved'],
              ['Your name and email', 'from Google'],
            ].map(([what, where]) => (
              <div key={what} className="flex justify-between gap-4 border-b border-line py-3">
                <dt>{what}</dt>
                <dd className="font-mono text-[12.5px] text-faint">{where}</dd>
              </div>
            ))}
          </dl>

          <div className="mt-5 flex min-h-11 justify-center" aria-busy={busy}>
            {GOOGLE_CLIENT_ID ? (
              <>
                {!ready && !error && <Skeleton className="h-11 w-[356px] max-w-full !rounded-md" />}
                {busy && (
                  <p role="status" className="flex items-center gap-2 text-sm text-muted">
                    <Spinner /> Signing you in…
                  </p>
                )}
                {/* Stays mounted: Google owns this element. */}
                <div ref={buttonRef} className={ready && !busy ? undefined : 'hidden'} />
              </>
            ) : (
              !TEST_LOGIN && (
                <p className="text-sm text-muted">
                  Google sign-in isn&apos;t configured on this server.
                </p>
              )
            )}
          </div>

          {TEST_LOGIN && (
            <TestLogin onDone={() => (onSignedIn?.(), onClose())} onError={setError} />
          )}

          {error && (
            <p role="alert" className="mt-4 text-sm text-danger">
              {error}
            </p>
          )}
          <Button variant="ghost" className="mt-3 w-full" onClick={onClose}>
            Not now
          </Button>
          <p className="mt-2 text-center text-[12.5px] text-faint">
            Viewers never need an account.{' '}
            <a
              href="/privacy"
              target="_blank"
              className="underline underline-offset-4 hover:text-ink"
            >
              Privacy policy
            </a>
          </p>
        </div>
      </div>
    </Modal>
  );
}

/** Dev and e2e builds only. Compiled out unless NEXT_PUBLIC_TEST_LOGIN=1. */
function TestLogin({ onDone, onError }: { onDone: () => void; onError: (m: string) => void }) {
  const [email, setEmail] = useState('dev@example.com');
  const [sending, setSending] = useState(false);
  return (
    <form
      className="mt-4 rounded-2xl bg-raised p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setSending(true);
        try {
          await signInForTesting(email);
          onDone();
        } catch (err) {
          onError((err as Error).message);
          setSending(false);
        }
      }}
    >
      <label htmlFor="test-email" className="text-xs font-medium text-muted">
        Test sign-in (dev only)
      </label>
      <div className="mt-1.5 flex gap-2">
        <input
          id="test-email"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="min-w-0 flex-1 rounded-full bg-surface px-3.5 py-1.5 text-sm"
        />
        <Button type="submit" variant="ink" size="sm" loading={sending}>
          Sign in
        </Button>
      </div>
    </form>
  );
}
