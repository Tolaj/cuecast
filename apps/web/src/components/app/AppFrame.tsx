'use client';

import { formatDuration, isCameraSupported } from '@cuecast/core';
import {
  AgentIcon,
  ArrowLeftIcon,
  ChevronDownIcon,
  LibraryIcon,
  LinkIcon,
  Logo,
  SearchIcon,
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
import { setSearch, useSearch } from '@/lib/search';
import { signOut, useSession } from '@/lib/session';
import { useRecorder } from '@/lib/use-recorder';
import { AppShell } from '../AppShell';
import { openFloating } from '../FloatingControls';
import { StorageMeter } from '../SidePanels';
import { SignInDialog } from '../SignInDialog';

/**
 * The frame of every app page: a white menu on the left, a search box, the record button and your
 * account on top, and the page on a soft canvas. The landing page, shared links and legal pages
 * keep the website look.
 */
export function AppFrame({
  title,
  back,
  actions,
  recording,
  showTitle = true,
  children,
}: {
  /** The page's heading. */
  title: ReactNode;
  /** Where "back" goes, with its label: for pages inside a page, such as one recording. */
  back?: { href: string; label: string };
  actions?: ReactNode;
  recording?: boolean;
  /** False when the page draws its own heading. */
  showTitle?: boolean;
  children: ReactNode;
}) {
  return (
    <AppShell recording={recording} footer={false}>
      <div className="app-theme min-h-dvh md:grid md:grid-cols-[248px_minmax(0,1fr)]">
        <SkipLink />
        <Suspense fallback={<div className="hidden bg-surface md:block" aria-hidden="true" />}>
          <Sidebar />
        </Suspense>
        <div className="flex min-w-0 flex-col">
          <TopBar />
          <main
            id="main"
            tabIndex={-1}
            className="mx-auto w-full max-w-[1180px] flex-1 px-4 pb-12 pt-2 outline-none sm:px-8"
          >
            {showTitle ? (
              <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2">
                {back && (
                  <Link
                    href={back.href}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full pr-2 text-[13px] font-medium text-muted hover:text-ink"
                  >
                    <ArrowLeftIcon width={16} height={16} />
                    {back.label}
                  </Link>
                )}
                <h1 className="min-w-0 truncate text-2xl font-bold tracking-[-0.03em]">{title}</h1>
                {actions && (
                  <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>
                )}
              </div>
            ) : null}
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
      className="flex flex-col gap-3 bg-surface px-0 pb-3 pt-5 md:sticky md:top-0 md:h-dvh md:gap-2 md:pb-6 md:pt-8"
    >
      <div className="px-6 md:px-8 md:pb-4">
        <Link href="/library" aria-label="Cuecast library" className="rounded-md text-ink">
          <Logo height={24} />
        </Link>
      </div>
      <Nav />
      <div className="mt-auto hidden px-6 md:block">
        <StorageMeter />
      </div>
    </aside>
  );
}

const itemBase =
  'relative flex h-12 shrink-0 items-center gap-4 whitespace-nowrap px-6 text-[15px] md:px-8';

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
  const groups = [
    {
      label: 'Menu',
      items: [
        {
          href: '/library',
          label: 'Library',
          icon: <LibraryIcon width={20} height={20} />,
          on: inLibrary && show !== 'shared',
        },
        {
          href: '/library?show=shared',
          label: 'Shared links',
          icon: <LinkIcon width={20} height={20} />,
          on: pathname === '/library' && show === 'shared',
        },
      ],
    },
    {
      label: 'Account',
      items: [
        {
          href: '/settings#agents',
          label: 'AI agent',
          icon: <AgentIcon width={20} height={20} />,
          on: pathname === '/settings' && (hash === '' || hash === '#agents'),
          dot: bridge.status === 'connected',
        },
        {
          href: '/settings#account',
          label: 'Settings',
          icon: <SettingsIcon width={20} height={20} />,
          on: pathname === '/settings' && hash !== '' && hash !== '#agents',
        },
      ],
    },
  ];
  return (
    <nav
      aria-label="Main"
      className="flex gap-1 overflow-x-auto [scrollbar-width:none] md:flex-col md:gap-0 md:overflow-visible"
    >
      {groups.map((g) => (
        <div key={g.label} className="flex shrink-0 gap-1 md:mt-3 md:flex-col md:gap-0">
          <p className="hidden px-8 pb-2 pt-2 text-[13px] text-faint md:block">{g.label}</p>
          {g.items.map((i) => (
            <Link
              key={i.href}
              href={i.href}
              aria-current={i.on ? 'page' : undefined}
              data-testid={i.label === 'AI agent' ? 'bridge-chip' : undefined}
              data-status={i.label === 'AI agent' ? bridge.status : undefined}
              className={cx(
                itemBase,
                i.on ? 'font-semibold text-ink' : 'text-muted hover:text-ink',
              )}
            >
              {i.on && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-2 left-0 top-2 hidden w-1 rounded-r-full bg-ink md:block"
                />
              )}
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
        </div>
      ))}
    </nav>
  );
}

/** Search on the left; the record button and your account on the right. */
function TopBar() {
  const search = useSearch();
  const pathname = usePathname();
  const router = useRouter();
  return (
    <header className="flex items-center gap-3 px-4 py-4 sm:px-8 sm:py-6">
      <label className="relative min-w-0 max-w-[440px] flex-1">
        <span className="sr-only">Search recordings</span>
        <SearchIcon className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
        <input
          type="search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            // Searching from another page takes you to the library, where the results are.
            if (e.target.value && pathname !== '/library') router.push('/library');
          }}
          placeholder="Search"
          className="h-11 w-full rounded-full bg-surface pl-11 pr-4 text-sm placeholder:text-faint"
        />
      </label>
      <div className="ml-auto flex items-center gap-3">
        <RecordButton />
        <UserMenu />
      </div>
    </header>
  );
}

/** Starts a recording from anywhere, the way the recorder on the library page does. */
function RecordButton() {
  const recorder = useRecorder();
  const [prefs] = useRecordingPrefs();
  const [starting, setStarting] = useState(false);
  const live = recorder.state === 'recording' || recorder.state === 'paused';
  const base =
    'flex h-11 items-center justify-center gap-2.5 rounded-full px-5 text-sm font-semibold';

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

/** Your name and picture; the menu under it has settings and sign out. */
function UserMenu() {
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
      <span className="block h-11 w-28 animate-pulse rounded-full bg-line" aria-hidden="true" />
    );
  }
  if (session.status === 'signed-out') {
    return (
      <>
        <button
          type="button"
          onClick={() => setSigningIn(true)}
          className="h-11 rounded-full bg-surface px-5 text-sm font-semibold hover:bg-raised"
        >
          Sign in
        </button>
        {signingIn && <SignInDialog onClose={() => setSigningIn(false)} />}
      </>
    );
  }
  const { name, email } = session.user;
  const item =
    'flex w-full items-center rounded-xl px-3 py-2.5 text-left text-sm hover:bg-raised focus:bg-raised focus:outline-none';
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-3 rounded-full py-1 pl-1 pr-2 text-left hover:bg-surface/70"
      >
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-ink text-sm font-semibold text-bg">
          <span aria-hidden="true">{initials(name)}</span>
        </span>
        <span className="hidden min-w-0 sm:block">
          <span className="sr-only">Account menu for </span>
          <span className="block max-w-[10rem] truncate text-sm font-semibold leading-tight">
            {name}
          </span>
          <span className="block max-w-[10rem] truncate text-xs text-muted">{email}</span>
        </span>
        <span className="sr-only sm:hidden">Account menu for {name}</span>
        <ChevronDownIcon width={14} height={14} className="hidden text-faint sm:block" />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Account"
          className="absolute right-0 top-full z-40 mt-2 w-60 rounded-2xl bg-surface p-1.5 shadow-[0_16px_40px_-12px_rgb(20_21_46/0.3)] ring-1 ring-line"
        >
          <div className="px-3 pb-2 pt-2 sm:hidden">
            <p className="truncate text-sm font-semibold">{name}</p>
            <p className="truncate text-[13px] text-muted">{email}</p>
          </div>
          <Link
            role="menuitem"
            href="/settings#account"
            className={item}
            onClick={() => setOpen(false)}
          >
            Settings
          </Link>
          <div className="my-1 border-t border-line" />
          <button
            role="menuitem"
            type="button"
            className={cx(item, 'font-medium text-danger')}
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
