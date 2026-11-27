'use client';

import { formatBytes, getStorageUsage, type StorageUsage } from '@cuecast/core';
import { Button, Card, ProgressBar, Spinner } from '@cuecast/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { deleteAccount, signOut, useSession } from '@/lib/session';
import { toast } from '@/lib/toast';
import { AppShell } from './AppShell';
import { SignInDialog } from './SignInDialog';

export function Settings() {
  return (
    <AppShell>
      <main className="mx-auto max-w-[760px] space-y-6 px-6 pb-28 pt-10">
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <AccountSection />
        <AgentsSection />
        <StorageSection />
        <DangerSection />
      </main>
    </AppShell>
  );
}

function AccountSection() {
  const session = useSession();
  const router = useRouter();
  const [signingIn, setSigningIn] = useState(false);
  return (
    <Card className="p-6">
      <h2 className="text-base font-semibold">Account</h2>
      {session.status === 'loading' ? (
        <p className="mt-4 flex items-center gap-2 text-sm text-muted">
          <Spinner /> Loading…
        </p>
      ) : session.status === 'signed-out' ? (
        <div className="mt-4 flex items-center justify-between gap-4">
          <p className="text-sm text-muted">
            You&apos;re not signed in. Recording, playback and download work without an account;
            sign in to share links.
          </p>
          <Button variant="ink" onClick={() => setSigningIn(true)}>
            Sign in
          </Button>
        </div>
      ) : (
        <div className="mt-5 flex items-center gap-4">
          <div className="grid h-12 w-12 place-items-center rounded-full bg-raised font-semibold">
            {session.user.name.slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{session.user.name}</p>
            <p className="truncate text-sm text-muted">{session.user.email} · Google</p>
          </div>
          <Button
            onClick={async () => {
              await signOut();
              router.push('/');
            }}
          >
            Sign out
          </Button>
        </div>
      )}
      {signingIn && <SignInDialog onClose={() => setSigningIn(false)} />}
    </Card>
  );
}

/** Phase 3 adds pairing; the install command is already stable. */
function AgentsSection() {
  const cmd = 'claude mcp add cuecast -- npx -y cuecast-mcp';
  return (
    <Card className="p-6">
      <h2 className="text-base font-semibold">AI agents (MCP)</h2>
      <p className="mt-1 text-sm text-muted">
        Let an AI agent start recordings, add markers and export files through a bridge on your
        computer. Video never leaves your device.
      </p>
      <div className="mt-4 flex items-center gap-3 rounded-ctl bg-stone-900 px-4 py-3 font-mono text-sm text-stone-100">
        <span className="select-none text-stone-500">$</span>
        <code className="flex-1 overflow-x-auto">{cmd}</code>
      </div>
      <p className="mt-3 text-xs text-muted">
        Pairing this browser with the agent bridge arrives in the next update.
      </p>
    </Card>
  );
}

function StorageSection() {
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  useEffect(() => void getStorageUsage().then(setUsage), []);
  return (
    <Card className="p-6">
      <h2 className="text-base font-semibold">Storage</h2>
      {usage ? (
        <>
          <div className="mt-4">
            <ProgressBar
              value={Math.max((usage.usage / (usage.quota || 1)) * 100, 1)}
              label="Storage used"
            />
          </div>
          <div className="mt-2.5 flex flex-wrap justify-between gap-2 text-sm">
            <span className="font-mono text-muted">
              {formatBytes(usage.usage)} of {formatBytes(usage.quota)} available
            </span>
            <span className="text-xs font-medium text-muted">
              {usage.persisted ? 'Kept when space runs low' : 'May be cleared when space runs low'}
            </span>
          </div>
        </>
      ) : (
        <p className="mt-3 text-sm text-muted">This browser doesn&apos;t report storage usage.</p>
      )}
      <p className="mt-3 text-sm text-muted">
        Recordings live in this browser only. Recordings made in the Chrome extension are stored
        there. Download a recording to move it.
      </p>
    </Card>
  );
}

function DangerSection() {
  const session = useSession();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (session.status !== 'signed-in') return null;
  return (
    <Card className="border-danger/30 p-6">
      <h2 className="text-base font-semibold text-danger">Delete account</h2>
      <p className="mt-1 text-sm text-muted">
        Deletes your account, every share link and its view history. Recordings in this browser stay
        here. This can&apos;t be undone.
      </p>
      <Button
        variant="danger"
        className="mt-4"
        disabled={busy}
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
    </Card>
  );
}
