'use client';

import { Logo, cx } from '@cuecast/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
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
    <header className="sticky top-0 z-20 border-b border-line bg-surface/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-[1120px] items-center gap-8 px-6">
        <Link href="/" className="rounded-md text-ink" aria-label="Cuecast home">
          <Logo height={30} />
        </Link>
        <nav className="flex gap-1 text-sm" aria-label="Main">
          {NAV.map((item) => {
            const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  'rounded-lg px-3 py-1.5',
                  active ? 'bg-raised font-medium' : 'text-muted hover:text-ink',
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          {session.status === 'signed-in' ? (
            <Link
              href="/settings"
              aria-label={`Account: ${session.user.name}`}
              className="grid h-9 w-9 place-items-center overflow-hidden rounded-full bg-raised text-sm font-semibold"
            >
              {initials(session.user.name)}
            </Link>
          ) : session.status === 'signed-out' ? (
            <button
              type="button"
              onClick={() => setSigningIn(true)}
              className="rounded-ctl border border-line bg-surface px-3.5 py-2 text-sm font-medium hover:bg-raised"
            >
              Sign in to share
            </button>
          ) : (
            <span className="h-9 w-24 animate-pulse rounded-ctl bg-raised" aria-hidden="true" />
          )}
        </div>
      </div>
      {signingIn && <SignInDialog onClose={() => setSigningIn(false)} />}
    </header>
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
    <header className="border-b border-line">
      <div className="mx-auto flex h-14 max-w-[1120px] items-center px-6">
        <Link href="/" className="rounded-md text-ink" aria-label="Cuecast home">
          <Logo height={24} />
        </Link>
        <Link href="/" className="ml-auto rounded-md text-sm text-muted hover:text-ink">
          Record your own
        </Link>
      </div>
    </header>
  );
}
