'use client';

import { AgentIcon, Logo, SkipLink, Spinner, cx } from '@cuecast/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { useBridge } from '@/lib/bridge-client';
import { useSession } from '@/lib/session';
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
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <BridgeChip />
          {session.status === 'signed-in' ? (
            <Link
              href="/settings"
              className="grid h-10 w-10 place-items-center overflow-hidden rounded-full bg-ink text-sm font-semibold text-bg"
            >
              <span aria-hidden="true">{initials(session.user.name)}</span>
              <span className="sr-only">Account settings for {session.user.name}</span>
            </Link>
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
