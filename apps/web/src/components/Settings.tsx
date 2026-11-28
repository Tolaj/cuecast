'use client';

import { formatBytes, getStorageUsage, type StorageUsage } from '@cuecast/core';
import { Button, ProgressBar, Skeleton, cx } from '@cuecast/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { deleteAccount, signOut, useSession } from '@/lib/session';
import { toast } from '@/lib/toast';
import { AgentsSettings } from './AgentsSettings';
import { AppShell } from './AppShell';
import { KeepRecordingsButton } from './SidePanels';
import { SignInDialog } from './SignInDialog';

const SECTIONS = [
  { id: 'agents', label: 'AI agent' },
  { id: 'account', label: 'Account' },
  { id: 'storage', label: 'Storage' },
  { id: 'delete', label: 'Delete account', danger: true },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

const isSection = (v: string): v is SectionId => SECTIONS.some((s) => s.id === v);

export function Settings() {
  // The section lives in the URL hash, so links like /settings#agents open the right one.
  const [section, setSection] = useState<SectionId>('agents');
  useEffect(() => {
    const read = () => {
      const h = window.location.hash.slice(1);
      if (isSection(h)) setSection(h);
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  return (
    <AppShell>
      <main
        id="main"
        tabIndex={-1}
        className="outline-none mx-auto max-w-[1180px] px-6 pb-28 pt-14 sm:pt-20"
      >
        <h1 className="text-[40px] font-semibold leading-[1.05] sm:text-[52px]">Settings</h1>
        <div className="mt-10 grid gap-10 md:grid-cols-[200px_minmax(0,1fr)] md:gap-16">
          <nav aria-label="Settings sections" className="md:sticky md:top-24 md:self-start">
            <ul className="flex gap-1 overflow-x-auto md:flex-col">
              {SECTIONS.map((s) => (
                <li key={s.id}>
                  <a
                    href={`#${s.id}`}
                    aria-current={section === s.id ? 'page' : undefined}
                    onClick={() => setSection(s.id)}
                    className={cx(
                      'block whitespace-nowrap rounded-xl px-3.5 py-2 text-[15px] transition-colors',
                      section === s.id
                        ? 'bg-raised font-medium text-ink'
                        : 'danger' in s
                          ? 'text-danger hover:bg-raised'
                          : 'text-muted hover:bg-raised hover:text-ink',
                    )}
                  >
                    {s.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="max-w-[720px]">
            {section === 'agents' && <AgentsSettings />}
            {section === 'account' && <AccountSection />}
            {section === 'storage' && <StorageSection />}
            {section === 'delete' && <DangerSection />}
          </div>
        </div>
      </main>
    </AppShell>
  );
}

function AccountSection() {
  const session = useSession();
  const router = useRouter();
  const [signingIn, setSigningIn] = useState(false);
  const [leaving, setLeaving] = useState(false);
  return (
    <section>
      <h2 className="text-[32px] font-semibold leading-tight">Account</h2>
      {session.status === 'loading' ? (
        <div className="mt-6 flex items-center gap-4" aria-busy="true" aria-label="Loading account">
          <Skeleton className="h-12 w-12" />
          <div className="flex-1">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="mt-2 h-3 w-56" />
          </div>
        </div>
      ) : session.status === 'signed-out' ? (
        <div className="mt-3 flex flex-1 flex-col items-start justify-between gap-5">
          <p className="text-sm leading-relaxed text-muted">
            Not signed in. Recording, playback and download work without an account. Sign in to
            share links.
          </p>
          <Button variant="ink" onClick={() => setSigningIn(true)}>
            Sign in
          </Button>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-ink font-semibold text-bg">
            {session.user.name.slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{session.user.name}</p>
            <p className="truncate text-sm text-muted">{session.user.email} · Google</p>
          </div>
          <Button
            loading={leaving}
            onClick={async () => {
              setLeaving(true);
              await signOut();
              router.push('/');
            }}
          >
            Sign out
          </Button>
        </div>
      )}
      {signingIn && <SignInDialog onClose={() => setSigningIn(false)} />}
    </section>
  );
}

function StorageSection() {
  const [usage, setUsage] = useState<StorageUsage | null | undefined>(undefined);
  useEffect(() => void getStorageUsage().then(setUsage), []);
  return (
    <section>
      <h2 className="text-[32px] font-semibold leading-tight">Storage</h2>
      <p className="mt-2 text-[15px] leading-relaxed text-muted">
        Recordings live in this browser only. Ones made in the Chrome extension are stored there.
        Download a recording to move it.
      </p>
      {usage === undefined ? (
        <div className="mt-8" aria-busy="true" aria-label="Loading storage">
          <Skeleton className="h-4 w-56" />
          <Skeleton className="mt-3 h-2 w-full" />
        </div>
      ) : usage ? (
        <>
          <p className="mt-8 text-sm tabular-nums text-muted">
            {formatBytes(usage.usage)} used of {formatBytes(usage.quota)} on this computer
          </p>
          <div className="mt-3">
            <ProgressBar
              value={Math.max((usage.usage / (usage.quota || 1)) * 100, 1)}
              label="Storage used"
            />
          </div>
        </>
      ) : (
        <p className="mt-3 text-sm text-muted">This browser doesn&apos;t report storage usage.</p>
      )}
      <div className="mt-5">
        <KeepRecordingsButton />
      </div>
    </section>
  );
}

function DangerSection() {
  const session = useSession();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (session.status === 'loading') {
    return (
      <section aria-busy="true" aria-label="Loading account">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="mt-4 h-4 w-full max-w-md" />
      </section>
    );
  }
  if (session.status !== 'signed-in') {
    return (
      <section>
        <h2 className="text-[32px] font-semibold leading-tight">Delete account</h2>
        <p className="mt-2 text-[15px] leading-relaxed text-muted">
          You&apos;re not signed in, so there&apos;s no account to delete. Recordings in this
          browser can be deleted from your recordings list.
        </p>
      </section>
    );
  }
  return (
    <section className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-8">
      <div className="max-w-lg">
        <h2 className="text-base font-semibold">Delete account</h2>
        <p className="mt-1 text-sm text-muted">
          Deletes your account, every share link and its view history. Recordings in this browser
          stay here. This can&apos;t be undone.
        </p>
      </div>
      <Button
        variant="danger"
        className="mt-6"
        loading={busy}
        onClick={async () => {
          const typed = window.prompt(
            `Type DELETE to permanently delete ${session.user.email} and all its links.`,
          );
          if (typed !== 'DELETE') return;
          setBusy(true);
          try {
            await deleteAccount();
            toast('Account deleted.');
            router.push('/');
          } catch (e) {
            toast((e as Error).message, 'error');
          } finally {
            setBusy(false);
          }
        }}
      >
        Delete account…
      </Button>
    </section>
  );
}
