'use client';

import { AgentIcon, Logo, SkipLink, Spinner, cx } from '@cuecast/ui';
import Link, { useLinkStatus } from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useBridge } from '@/lib/bridge-client';
import { signOut, useSession } from '@/lib/session';
import { SignInDialog } from './SignInDialog';

const NAV = [
  { href: '/library', label: 'Library' },
  { href: '/settings', label: 'Settings' },
];

const pill =
  'inline-flex h-9 items-center justify-center rounded-full px-4 text-[13px] font-semibold';

/**
 * A black rounded block at the top of a page: the header plus whatever the page leads with.
 * Components inside pick up the black theme.
 */
export function Hero({ header, children }: { header: ReactNode; children?: ReactNode }) {
  return (
    <div className="px-3 pt-3 sm:px-6 sm:pt-6">
      <div className="on-black rounded-panel bg-bg px-5 pb-8 sm:px-7">
        <div className="mx-auto max-w-[1200px]">
          {header}
          {children}
        </div>
      </div>
    </div>
  );
}

function HeaderRow({ children }: { children: ReactNode }) {
  return (
    <header className="flex min-h-20 flex-wrap items-center gap-x-6 gap-y-3 py-3 text-sm">
      <SkipLink />
      <Link href="/" className="rounded-md text-ink" aria-label="Cuecast home">
        <Logo height={24} />
      </Link>
      {children}
    </header>
  );
}

/** For the signed-in-capable app pages: navigation, agent status and the account. */
export function AppHeader({ breadcrumb }: { breadcrumb?: string }) {
  const pathname = usePathname();
  const session = useSession();
  const [signingIn, setSigningIn] = useState(false);

  return (
    <HeaderRow>
      {breadcrumb ? (
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2.5 text-muted">
          <Link href="/library" className="rounded-md hover:text-ink">
            Library
          </Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page" className="max-w-[40ch] truncate font-semibold text-ink">
            {breadcrumb}
          </span>
        </nav>
      ) : (
        <nav aria-label="Main" className="flex gap-5">
          {NAV.map((item) => {
            const active = pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  'relative rounded-md py-1',
                  active ? 'font-semibold text-ink' : 'text-muted hover:text-ink',
                )}
              >
                {item.label}
                <PendingDot />
              </Link>
            );
          })}
        </nav>
      )}
      <div className="ml-auto flex items-center gap-2.5">
        <BridgeChip />
        {breadcrumb && (
          <Link
            href="/library"
            className={cx(pill, 'hidden gap-2 bg-ink text-bg hover:opacity-85 sm:inline-flex')}
          >
            <span className="h-2 w-2 rounded-full bg-rec" aria-hidden="true" />
            New recording
          </Link>
        )}
        {session.status === 'signed-in' ? (
          <AccountMenu name={session.user.name} email={session.user.email} />
        ) : session.status === 'signed-out' ? (
          <button
            type="button"
            onClick={() => setSigningIn(true)}
            className={cx(pill, 'bg-ink text-bg hover:opacity-85')}
          >
            Sign in
          </button>
        ) : (
          <span className="h-9 w-20 animate-pulse rounded-full bg-raised" aria-hidden="true" />
        )}
      </div>
      {signingIn && <SignInDialog onClose={() => setSigningIn(false)} />}
    </HeaderRow>
  );
}

/** For people who arrived from a link, and for the plain pages (privacy, terms, errors). */
export function ViewerHeader() {
  return (
    <HeaderRow>
      <Link href="/" className={cx(pill, 'ml-auto bg-ink text-bg hover:opacity-85')}>
        Record your own
      </Link>
    </HeaderRow>
  );
}

const LANDING_NAV = [
  { href: '#try', label: 'Try it' },
  { href: '#why', label: 'Why Cuecast' },
  { href: 'https://github.com/Tolaj/cuecast', label: 'GitHub' },
];

export function LandingHeader() {
  return (
    <HeaderRow>
      <nav aria-label="On this page" className="hidden gap-5 text-muted md:flex">
        {LANDING_NAV.map((i) => (
          <a key={i.href} href={i.href} className="rounded-md hover:text-ink">
            {i.label}
          </a>
        ))}
      </nav>
      <span className="ml-auto flex gap-2.5">
        <Link href="/library" className={cx(pill, 'border border-line bg-surface hover:bg-raised')}>
          Open the app
        </Link>
        <Link href="/settings#agents" className={cx(pill, 'bg-ink text-bg hover:opacity-85')}>
          Connect your agent
        </Link>
      </span>
    </HeaderRow>
  );
}

/** AI agent connection: always visible, so people can find it and see its state at a glance. */
function BridgeChip() {
  const { status } = useBridge();
  const copy: Record<typeof status, { label: string; style: string; busy?: boolean }> = {
    unpaired: { label: 'Connect an agent', style: 'border-line text-ink hover:bg-raised' },
    connecting: { label: 'Agent connecting', style: 'border-line text-muted', busy: true },
    unreachable: { label: 'Agent offline', style: 'border-line text-muted hover:bg-raised' },
    connected: { label: 'Agent connected', style: 'border-transparent bg-ok-soft text-ok' },
    'bad-token': { label: 'Pair agent again', style: 'border-transparent bg-warn-soft text-warn' },
  };
  const c = copy[status];
  return (
    <Link
      href="/settings#agents"
      data-testid="bridge-chip"
      data-status={status}
      title="AI agents like Claude Code can record and share through Cuecast"
      className={cx(pill, 'hidden gap-2 border sm:inline-flex', c.style)}
    >
      {c.busy ? <Spinner className="h-4 w-4" /> : <AgentIcon width={16} height={16} />}
      {c.label}
    </Link>
  );
}

/** Pulses under a nav link from the click until its page arrives. Must be rendered inside a Link. */
function PendingDot() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <span
      role="status"
      className="absolute -bottom-1 left-0 right-0 h-0.5 animate-pulse rounded-full bg-ink"
    >
      <span className="sr-only">Loading page</span>
    </span>
  );
}

/** The avatar opens a small menu: who's signed in, where to go, and sign out. */
function AccountMenu({ name, email }: { name: string; email: string }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const items = () => [
      ...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
    ];
    items()[0]?.focus();
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const list = items();
        const i = list.indexOf(document.activeElement as HTMLElement);
        const next = e.key === 'ArrowDown' ? i + 1 : i - 1;
        list[(next + list.length) % list.length]?.focus();
      }
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const item =
    'flex w-full items-center rounded-xl px-3 py-2 text-left text-sm hover:bg-raised focus:bg-raised focus:outline-none';
  return (
    <div className="relative" ref={ref}>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="grid h-9 w-9 place-items-center rounded-full bg-ink text-xs font-semibold text-bg hover:opacity-85"
      >
        <span aria-hidden="true">{initials(name)}</span>
        <span className="sr-only">Account menu for {name}</span>
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Account"
          className="on-white absolute right-0 top-full z-30 mt-2 w-64 rounded-2xl border border-line bg-surface p-1.5 shadow-[0_16px_40px_-12px_rgb(0_0_0/0.35)]"
        >
          <div className="px-3 pb-2.5 pt-2">
            <p className="truncate text-sm font-semibold">{name}</p>
            <p className="truncate text-[13px] text-muted">{email}</p>
          </div>
          <div className="my-1 border-t border-line" />
          <Link role="menuitem" href="/library" className={item} onClick={() => setOpen(false)}>
            Your library
          </Link>
          <Link role="menuitem" href="/settings" className={item} onClick={() => setOpen(false)}>
            Settings
          </Link>
          <div className="my-1 border-t border-line" />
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
