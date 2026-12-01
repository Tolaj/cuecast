'use client';

import { formatDuration, isCameraSupported } from '@cuecast/core';
import {
  AgentIcon,
  ArrowLeftIcon,
  LibraryIcon,
  LinkIcon,
  Logo,
  SettingsIcon,
  SkipLink,
  Spinner,
  cx,
} from '@cuecast/ui';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { useBridge } from '@/lib/bridge-client';
import { useRecordingPrefs } from '@/lib/recording-prefs';
import { signOut, useSession } from '@/lib/session';
import { useRecorder } from '@/lib/use-recorder';
import { AppShell } from '../AppShell';
import { openFloating } from '../FloatingControls';
import { StorageMeter } from '../SidePanels';
import { SignInDialog } from '../SignInDialog';

/**
 * The frame of every app page: a menu on the left, a slim bar on top with the page's title and
 * actions, and the page below. The landing page, shared links and legal pages keep the website look.
 */
export function AppFrame({
  title,
  back,
  actions,
  recording,
  children,
}: {
  /** The page's heading. */
  title: ReactNode;
  /** Where "back" goes, with its label: for pages inside a page, such as one recording. */
  back?: { href: string; label: string };
  actions?: ReactNode;
  recording?: boolean;
  children: ReactNode;
}) {
  return (
    <AppShell recording={recording} footer={false}>
      <div className="min-h-dvh bg-bg md:grid md:grid-cols-[232px_minmax(0,1fr)]">
        <SkipLink />
        <Suspense fallback={<div className="hidden md:block" aria-hidden="true" />}>
          <Sidebar />
        </Suspense>
        <div className="flex min-w-0 flex-col">
          <header className="sticky top-0 z-20 flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-bg/90 px-4 py-2 backdrop-blur sm:px-7">
            {back && (
              <Link
                href={back.href}
                className="inline-flex h-8 items-center gap-1.5 rounded-full pr-2 text-[13px] font-medium text-muted hover:text-ink"
              >
                <ArrowLeftIcon width={16} height={16} />
                {back.label}
              </Link>
            )}
            <h1 className="min-w-0 truncate text-lg font-semibold tracking-[-0.02em]">{title}</h1>
            {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
          </header>
          <main
            id="main"
            tabIndex={-1}
            className="mx-auto w-full max-w-[1120px] flex-1 px-4 py-6 outline-none sm:px-7"
          >
            {children}
          </main>
        </div>
      </div>
    </AppShell>
  );
}

function Sidebar() {
  return (
    <aside
      aria-label="Cuecast"
      className="flex flex-col gap-2 border-b border-line bg-raised p-3 md:sticky md:top-0 md:h-dvh md:gap-1 md:border-b-0 md:border-r"
    >
      <div className="flex items-center gap-2 md:flex-col md:items-stretch md:gap-3 md:px-2 md:pb-2 md:pt-1">
        <Link href="/library" aria-label="Cuecast library" className="shrink-0 rounded-md text-ink">
          <Logo height={22} />
        </Link>
        <div className="ml-auto flex items-center gap-2 md:ml-0 md:block">
          <RecordButton />
          <span className="md:hidden">
            <Account compact />
          </span>
        </div>
      </div>
      <Nav />
      <div className="mt-auto hidden flex-col gap-2 md:flex">
        <StorageMeter />
        <Account />
      </div>
    </aside>
  );
}

/** Starts a recording from anywhere, the way the recorder on the library page does. */
function RecordButton() {
  const recorder = useRecorder();
  const [prefs] = useRecordingPrefs();
  const router = useRouter();
  const [starting, setStarting] = useState(false);
  const live = recorder.state === 'recording' || recorder.state === 'paused';
  const base =
    'flex h-10 items-center justify-center gap-2.5 rounded-xl px-5 text-sm font-semibold md:mb-1 md:w-full';

  if (live) {
    return (
      <button
        type="button"
        onClick={recorder.stop}
        className={cx(base, 'bg-rec text-white hover:opacity-90')}
        title="Stop and save this recording"
      >
        <span className="h-2.5 w-2.5 rounded-sm bg-white" aria-hidden="true" />
        Stop
        <span className="font-mono text-[13px] tabular-nums opacity-85">
          {formatDuration(recorder.elapsedMs)}
        </span>
      </button>
    );
  }
  return (
    <button
      type="button"
      disabled={!recorder.supported || starting}
      aria-busy={starting || undefined}
      onClick={async () => {
        setStarting(true);
        router.prefetch('/library');
        const started = recorder.start({
          source: 'tab',
          systemAudio: prefs.systemAudio,
          mic: prefs.mic,
          micDeviceId: prefs.micDeviceId ?? undefined,
          camera: isCameraSupported() && prefs.camera,
          quality: prefs.quality,
        });
        // The click is what lets Chrome float the controls over every tab and app.
        void openFloating().catch(() => {});
        await started;
        setStarting(false);
      }}
      className={cx(base, 'bg-ink text-bg hover:opacity-85 disabled:opacity-50')}
    >
      {starting ? (
        <Spinner />
      ) : (
        <span className="h-2.5 w-2.5 rounded-full bg-rec" aria-hidden="true" />
      )}
      Record
    </button>
  );
}

const itemBase =
  'relative flex h-9 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 text-sm';

function Nav() {
  const pathname = usePathname();
  const show = useSearchParams().get('show');
  const bridge = useBridge();
  const [hash, setHash] = useState('');
  useEffect(() => {
    const read = () => setHash(window.location.hash);
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, [pathname]);

  const inLibrary = pathname === '/library' || pathname.startsWith('/library/');
  const items = [
    {
      href: '/library',
      label: 'Library',
      icon: <LibraryIcon width={18} height={18} />,
      on: inLibrary && show !== 'shared',
    },
    {
      href: '/library?show=shared',
      label: 'Shared links',
      icon: <LinkIcon width={18} height={18} />,
      on: pathname === '/library' && show === 'shared',
    },
    {
      href: '/settings#agents',
      label: 'AI agent',
      icon: <AgentIcon width={18} height={18} />,
      on: pathname === '/settings' && (hash === '' || hash === '#agents'),
      dot: bridge.status === 'connected',
    },
    {
      href: '/settings#account',
      label: 'Settings',
      icon: <SettingsIcon width={18} height={18} />,
      on: pathname === '/settings' && hash !== '' && hash !== '#agents',
    },
  ];
  return (
    <nav
      aria-label="Main"
      className="-mx-1 flex gap-1 overflow-x-auto px-1 [scrollbar-width:none] md:mx-0 md:flex-col md:overflow-visible md:px-0"
    >
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          aria-current={i.on ? 'page' : undefined}
          data-testid={i.label === 'AI agent' ? 'bridge-chip' : undefined}
          data-status={i.label === 'AI agent' ? bridge.status : undefined}
          className={cx(
            itemBase,
            i.on
              ? 'bg-surface font-semibold text-ink shadow-[0_0_0_1px_var(--line)]'
              : 'text-muted hover:bg-line/50 hover:text-ink',
          )}
        >
          {i.icon}
          {i.label}
          {i.dot && (
            <span
              className="ml-auto h-2 w-2 rounded-full bg-ok"
              role="img"
              aria-label="Connected"
            />
          )}
        </Link>
      ))}
    </nav>
  );
}

/** Who is signed in, with a small menu above it. Signed out: a way to sign in. */
function Account({ compact = false }: { compact?: boolean }) {
  const session = useSession();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (session.status === 'loading') {
    return (
      <span className="block h-10 w-full animate-pulse rounded-xl bg-line" aria-hidden="true" />
    );
  }
  if (session.status === 'signed-out') {
    return (
      <>
        <button
          type="button"
          onClick={() => setSigningIn(true)}
          className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm font-semibold hover:bg-raised"
        >
          Sign in
        </button>
        {signingIn && <SignInDialog onClose={() => setSigningIn(false)} />}
      </>
    );
  }
  const { name, email } = session.user;
  const item =
    'flex w-full items-center rounded-lg px-3 py-2 text-left text-sm hover:bg-raised focus:bg-raised focus:outline-none';
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cx(
          'flex items-center gap-2.5 rounded-xl text-left hover:bg-line/50',
          compact ? 'p-0' : 'w-full p-2',
        )}
      >
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-ink text-xs font-semibold text-bg">
          <span aria-hidden="true">{initials(name)}</span>
        </span>
        {compact ? (
          <span className="sr-only">Account menu for {name}</span>
        ) : (
          <span className="min-w-0">
            <span className="sr-only">Account menu for </span>
            <span className="block truncate text-[13px] font-semibold leading-tight">{name}</span>
            <span className="block truncate text-xs text-muted">{email}</span>
          </span>
        )}
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Account"
          className={cx(
            'absolute z-40 w-60 rounded-2xl border border-line bg-surface p-1.5 shadow-[0_16px_40px_-12px_rgb(0_0_0/0.35)]',
            compact ? 'right-0 top-full mt-2' : 'bottom-full left-0 mb-2',
          )}
        >
          <div className="px-3 pb-2 pt-2">
            <p className="truncate text-sm font-semibold">{name}</p>
            <p className="truncate text-[13px] text-muted">{email}</p>
          </div>
          <div className="my-1 border-t border-line" />
          <Link
            role="menuitem"
            href="/settings#account"
            className={item}
            onClick={() => setOpen(false)}
          >
            Settings
          </Link>
          <button
            role="menuitem"
            type="button"
            className={item}
            onClick={async () => {
              setOpen(false);
              await signOut();
              router.push('/');
            }}
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return (
    ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '')).toUpperCase() ||
    '?'
  );
}
