'use client';

import { AgentIcon, Logo, SkipLink, Spinner, cx } from '@cuecast/ui';
import Link, { useLinkStatus } from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useBridge } from '@/lib/bridge-client';
import { signOut, useSession } from '@/lib/session';
import { SignInDialog } from './SignInDialog';

const NAV = [
  { href: '/', label: 'Record' },
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/settings', label: 'Settings' },
];

export function AppHeader() {
  const pathname = usePathname();
  const session = useSession();
  const [signingIn, setSigningIn] = useState(false);

  return (
    <header className="sticky top-0 z-20 bg-bg/80 backdrop-blur-md">
      <SkipLink />
      <div className="mx-auto flex h-[72px] max-w-[1180px] items-center gap-10 px-6">
        <Link href="/" className="rounded-md text-ink" aria-label="Cuecast home">
          <Logo height={30} />
        </Link>
        <nav className="flex gap-6 text-[15px]" aria-label="Main">
          {NAV.map((item) => {
            const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  'relative rounded-md py-1 transition-colors',
                  active
                    ? 'font-medium text-ink after:absolute after:-bottom-1 after:left-1/2 after:h-1 after:w-1 after:-translate-x-1/2 after:rounded-full after:bg-accent'
                    : 'text-muted hover:text-ink',
                )}
              >
                {item.label}
                <PendingDot />
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <BridgeChip />
          {session.status === 'signed-in' ? (
            <AccountMenu name={session.user.name} email={session.user.email} />
          ) : session.status === 'signed-out' ? (
            <button
              type="button"
              onClick={() => setSigningIn(true)}
              className="h-10 rounded-full bg-ink px-5 text-sm font-medium text-bg hover:opacity-85"
            >
              Sign in to share
            </button>
          ) : (
            <span className="h-10 w-28 animate-pulse rounded-full bg-raised" aria-hidden="true" />
          )}
        </div>
      </div>
      {signingIn && <SignInDialog onClose={() => setSigningIn(false)} />}
    </header>
  );
}

/** AI agent connection: always visible, so people can find it and see its state at a glance. */
function BridgeChip() {
  const { status } = useBridge();
  const copy: Record<typeof status, { label: string; style: string; busy?: boolean }> = {
    unpaired: { label: 'Connect an agent', style: 'bg-raised text-muted hover:text-ink' },
    connecting: { label: 'Agent connecting', style: 'bg-raised text-muted', busy: true },
    unreachable: { label: 'Agent offline', style: 'bg-raised text-muted hover:text-ink' },
    connected: { label: 'Agent connected', style: 'bg-ok-soft text-ok' },
    'bad-token': { label: 'Pair agent again', style: 'bg-warn-soft text-warn' },
  };
  const c = copy[status];
  return (
    <Link
      href="/settings#agents"
      data-testid="bridge-chip"
      data-status={status}
      title="AI agents like Claude Code can record and share through Cuecast"
      className={cx(
        'hidden h-10 items-center gap-2 rounded-full pl-3.5 pr-4 text-[13px] font-medium transition-colors sm:inline-flex',
        c.style,
      )}
    >
      {c.busy ? <Spinner className="h-4 w-4" /> : <AgentIcon width={17} height={17} />}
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
      className="absolute -bottom-2 left-0 right-0 h-0.5 animate-pulse rounded-full bg-accent"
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
        className="grid h-10 w-10 place-items-center overflow-hidden rounded-full bg-ink text-sm font-semibold text-bg transition hover:opacity-85"
      >
        <span aria-hidden="true">{initials(name)}</span>
        <span className="sr-only">Account menu for {name}</span>
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Account"
          className="absolute right-0 top-full z-30 mt-2 w-64 rounded-2xl bg-surface p-1.5 shadow-[0_16px_40px_-12px_rgb(40_20_10/0.3)] ring-1 ring-line"
        >
          <div className="px-3 pb-2.5 pt-2">
            <p className="truncate text-sm font-medium">{name}</p>
            <p className="truncate text-[13px] text-muted">{email}</p>
          </div>
          <div className="my-1 border-t border-line" />
          <Link role="menuitem" href="/dashboard" className={item} onClick={() => setOpen(false)}>
            Your links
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

export function ViewerHeader() {
  return (
    <header>
      <SkipLink />
      <div className="mx-auto flex h-[72px] max-w-[1180px] items-center px-6">
        <Link href="/" className="rounded-md text-ink" aria-label="Cuecast home">
          <Logo height={24} />
        </Link>
        <Link
          href="/"
          className="ml-auto inline-flex h-10 items-center rounded-full bg-raised px-5 text-sm font-medium hover:bg-line"
        >
          Record your own
        </Link>
      </div>
    </header>
  );
}
