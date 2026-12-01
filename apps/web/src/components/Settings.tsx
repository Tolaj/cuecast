'use client';

import { formatBytes, getStorageUsage, type StorageUsage } from '@cuecast/core';
import { Button, ProgressBar, Skeleton, cx } from '@cuecast/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { deleteAccount, signOut, useSession } from '@/lib/session';
import { toast } from '@/lib/toast';
import { AgentsSettings } from './AgentsSettings';
import { AppFrame } from './app/AppFrame';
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
    <AppFrame title="Settings">
      <nav aria-label="Settings sections" className="mb-6 border-b border-line">
        <ul className="-mb-px flex flex-wrap gap-1">
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <a
                href={`#${s.id}`}
                aria-current={section === s.id ? 'page' : undefined}
                onClick={() => setSection(s.id)}
                className={cx(
                  'flex h-10 items-center whitespace-nowrap border-b-2 px-3.5 text-sm font-semibold',
                  section === s.id
                    ? 'border-ink text-ink'
                    : cx(
                        'border-transparent hover:text-ink',
                        'danger' in s ? 'text-danger' : 'text-muted',
                      ),
                )}
              >
                {s.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 max-w-[820px]">
        {section === 'agents' && <AgentsSettings />}
        {section === 'account' && <AccountSection />}
        {section === 'storage' && <StorageSection />}
        {section === 'delete' && <DangerSection />}
      </div>
    </AppFrame>
  );
}

function Heading({ title, note }: { title: string; note?: string }) {
  return (
    <div className="mb-4">
      <h2 className="text-xl font-semibold tracking-[-0.02em]">{title}</h2>
      {note && <p className="mt-1 text-faint">{note}</p>}
    </div>
  );
}

function AccountSection() {
  const session = useSession();
  const router = useRouter();
  const [signingIn, setSigningIn] = useState(false);
  const [leaving, setLeaving] = useState(false);
  return (
    <section>
      <Heading title="Account" />
      <div className="flex flex-wrap items-center gap-4 rounded-card border border-line p-6">
        {session.status === 'loading' ? (
          <div
            className="flex flex-1 items-center gap-4"
            aria-busy="true"
            aria-label="Loading account"
          >
            <Skeleton className="h-13 w-13" />
            <div className="flex-1">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="mt-2 h-3 w-56" />
            </div>
          </div>
        ) : session.status === 'signed-out' ? (
          <>
            <p className="flex-[1_1_280px] leading-relaxed text-muted">
              Not signed in. Recording, playback and download work without an account. Sign in to
              share links.
            </p>
            <Button variant="ink" onClick={() => setSigningIn(true)}>
              Sign in
            </Button>
          </>
        ) : (
          <>
            <div className="grid h-13 w-13 shrink-0 place-items-center rounded-full bg-ink font-semibold text-bg">
              {session.user.name.slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0 flex-[1_1_200px]">
              <p className="truncate font-semibold">{session.user.name}</p>
              <p className="truncate text-faint">{session.user.email} · Google</p>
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
          </>
        )}
      </div>
      {signingIn && <SignInDialog onClose={() => setSigningIn(false)} />}
    </section>
  );
}

function StorageSection() {
  const [usage, setUsage] = useState<StorageUsage | null | undefined>(undefined);
  useEffect(() => void getStorageUsage().then(setUsage), []);
  return (
    <section>
      <Heading title="Storage" />
      <div className="flex flex-col gap-4 rounded-card border border-line p-6">
        {usage === undefined ? (
          <div aria-busy="true" aria-label="Loading storage">
            <Skeleton className="h-11 w-56" />
            <Skeleton className="mt-4 h-2.5 w-full" />
          </div>
        ) : usage ? (
          <>
            <p className="flex flex-wrap items-baseline gap-2.5">
              <span className="text-[44px] font-bold leading-none tracking-[-0.04em] tabular-nums">
                {formatBytes(usage.usage)}
              </span>
              <span className="text-faint">of {formatBytes(usage.quota)} on this computer</span>
            </p>
            <ProgressBar
              value={Math.max((usage.usage / (usage.quota || 1)) * 100, 1)}
              label="Storage used"
            />
          </>
        ) : (
          <p className="text-muted">This browser doesn&apos;t report storage usage.</p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex-[1_1_280px] text-faint">
            Recordings live in this browser only. Download one to move it.
          </p>
          <KeepRecordingsButton />
        </div>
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
        <Heading title="Delete account" />
        <p className="rounded-card border border-line p-6 leading-relaxed text-muted">
          You&apos;re not signed in, so there&apos;s no account to delete. Recordings in this
          browser can be deleted from your library.
        </p>
      </section>
    );
  }
  return (
    <section>
      <Heading title="Delete account" />
      <div className="flex flex-col items-start gap-4 rounded-card border border-danger-line bg-danger/5 p-6">
        <p className="leading-relaxed text-muted">
          Removes your account, every share link and its view history. Recordings in this browser
          stay here. This can&apos;t be undone.
        </p>
        <Button
          variant="danger"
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
      </div>
    </section>
  );
}
