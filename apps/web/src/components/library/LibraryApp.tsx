'use client';

import { formatBytes, type StoredRecording } from '@cuecast/core';
import { Button, SearchIcon, Skeleton, cx } from '@cuecast/ui';
import Link from 'next/link';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useBridge } from '@/lib/bridge-client';
import { getDeviceId } from '@/lib/device';
import { answerEarlier, useRecords } from '@/lib/records';
import { useExtensionRecordings } from '@/lib/extension';
import { useLibrary } from '@/lib/library';
import { useSender } from '@/lib/sender';
import { useSession } from '@/lib/session';
import { useRecorder } from '@/lib/use-recorder';
import { AgentBanner } from '../AgentPrompts';
import { AppShell } from '../AppShell';
import { RecoveryNotice } from '../RecoveryNotice';
import { ShareDialog } from '../ShareDialog';
import { KeepRecordingsButton, StorageLine } from '../SidePanels';
import { SignInDialog } from '../SignInDialog';
import { AppHeader, Hero } from '../SiteHeader';
import { IdleRecorder, LiveRecorder } from './RecordBar';
import { RecordingRow } from './RecordingRow';
import { buildRows } from './rows';

/** Recording and every recording and link, on one page. */
export function LibraryApp() {
  const recorder = useRecorder();
  const live = recorder.state !== 'idle' && recorder.state !== 'starting';

  useEffect(() => {
    document.title = live ? '● Recording · Cuecast' : 'Library · Cuecast';
  }, [live]);

  return (
    <AppShell recording={live}>
      <Hero header={<AppHeader />}>
        <div id="main" tabIndex={-1} className="pb-1 pt-7 outline-none">
          <h1 className="text-[clamp(36px,5vw,64px)] font-bold leading-none tracking-[-0.055em]">
            Record the next demo.
          </h1>
        </div>
      </Hero>

      <section
        aria-label="Recorder"
        className="mx-auto flex max-w-[1248px] flex-wrap items-stretch gap-4 px-6 pt-8"
      >
        <div
          className={cx('flex min-w-0 flex-col gap-4', live ? 'basis-full' : 'flex-[999_1_560px]')}
        >
          {live ? (
            <>
              {recorder.agent && <AgentBanner agent={recorder.agent} />}
              <LiveRecorder recorder={recorder} />
            </>
          ) : (
            <>
              <IdleRecorder recorder={recorder} />
              <AskAgent />
            </>
          )}
        </div>
        <Stats wide={live} />
      </section>

      {/* Out of reach while recording, so nothing gets deleted by accident. */}
      <main className={live ? 'opacity-50' : undefined} inert={live}>
        <div className="mx-auto max-w-[1248px] px-6 py-10">
          {!live && <RecoveryNotice />}
          <Recordings />
        </div>
      </main>
    </AppShell>
  );
}

const ASK = 'demo the signup flow and share it';

/** The other way to record: hand it to the AI agent. */
function AskAgent() {
  const { status } = useBridge();
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-1 flex-col justify-between gap-3.5 rounded-card border border-line px-6 py-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold tracking-normal">Or ask your agent</h2>
        {status === 'connected' ? (
          <span className="text-[13px] font-semibold text-ok">Agent connected</span>
        ) : (
          <Link
            href="/settings#agents"
            className="text-[13px] font-semibold underline underline-offset-4"
          >
            Connect an agent
          </Link>
        )}
      </div>
      <p className="flex items-center gap-2.5 rounded-full bg-raised py-1.5 pl-[18px] pr-1.5 font-mono text-[13px]">
        <span className="text-faint" aria-hidden="true">
          &gt;
        </span>
        <span className="min-w-0 flex-1 truncate">{ASK}</span>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(ASK).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="h-8 rounded-full bg-ink px-3.5 font-sans text-[12.5px] font-semibold text-bg hover:opacity-85"
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </p>
    </div>
  );
}

function Stats({ wide = false }: { wide?: boolean }) {
  const { loaded, recordings } = useLibrary();
  const extension = useExtensionRecordings();
  const { links, statuses } = useSender();
  const watching = Object.values(statuses).reduce((n, s) => n + s.sending, 0);
  const views = links.reduce((n, l) => n + l.viewCount, 0);
  const here = new Set(recordings.map((r) => r.id));
  const bytes =
    recordings.reduce((n, r) => n + r.size, 0) +
    extension.recordings.filter((r) => !here.has(r.id)).reduce((n, r) => n + r.size, 0);
  const stats = [
    { value: String(watching), label: 'watching now' },
    { value: String(views), label: views === 1 ? 'view' : 'views' },
    { value: loaded ? formatBytes(bytes) : null, label: 'on this computer' },
    { value: '0 B', label: 'video uploaded' },
  ];
  return (
    <ul
      aria-label="Right now"
      data-testid="live-strip"
      className={cx(
        'grid flex-[1_1_420px] grid-cols-2 gap-px overflow-hidden rounded-card border border-line bg-line',
        wide && 'sm:grid-cols-4',
      )}
    >
      {stats.map((s) => (
        <li key={s.label} className="flex flex-col gap-2 bg-surface px-6 py-5">
          <p className="text-sm text-muted first-letter:uppercase">{s.label}</p>
          {s.value === null ? (
            <Skeleton className="h-9 w-24" />
          ) : (
            <p className="text-[32px] font-bold leading-none tracking-[-0.04em] tabular-nums">
              {s.value}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

function Recordings() {
  const { loaded, recordings } = useLibrary();
  const sender = useSender();
  const session = useSession();
  const [query, setQuery] = useState('');
  // `undefined`: nothing chosen yet, so the first row is open.
  const [openId, setOpenId] = useState<string | null | undefined>(undefined);
  const [sharing, setSharing] = useState<StoredRecording | null>(null);
  const [signingIn, setSigningIn] = useState<StoredRecording | null>(null);

  const extension = useExtensionRecordings();
  const { records, pending, loaded: recordsLoaded } = useRecords();
  const { rows, ended } = useMemo(
    () =>
      buildRows({
        recordings,
        extension,
        records,
        links: sender.links,
        deviceId: typeof window === 'undefined' ? '' : getDeviceId(),
      }),
    [recordings, extension, records, sender.links],
  );

  const q = query.trim().toLowerCase();
  const visible = q ? rows.filter((r) => r.name.toLowerCase().includes(q)) : rows;
  const share = (rec: StoredRecording) =>
    session.status === 'signed-in' ? setSharing(rec) : setSigningIn(rec);
  const loadedAll =
    loaded &&
    extension.installed !== undefined &&
    (session.status !== 'signed-in' || recordsLoaded);

  return (
    <section aria-labelledby="lib-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="lib-title" className="text-[28px] font-bold">
            Library
          </h2>
          <StorageLine />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative">
            <span className="sr-only">Search recordings</span>
            <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search recordings"
              className="h-10 w-64 rounded-full border border-line pl-10 pr-4 text-sm placeholder:text-faint"
            />
          </label>
          <KeepRecordingsButton />
        </div>
      </div>

      {session.status === 'signed-in' && sender.linksError && (
        <div role="status" className="rounded-[20px] bg-warn-soft px-5 py-4 text-warn">
          <h3 className="font-semibold tracking-normal">Can&apos;t reach Cuecast right now</h3>
          <p className="mt-1 text-sm">
            Your recordings are safe in this browser. Link details may be out of date; retrying…
          </p>
        </div>
      )}

      {pending > 0 && <EarlierPrompt count={pending} />}

      {!loadedAll ? (
        <div aria-busy="true" className="flex flex-col gap-4">
          <span className="sr-only" role="status">
            Loading your recordings…
          </span>
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="flex items-center gap-4 rounded-[20px] border border-line p-3.5"
            >
              <Skeleton className="h-[63px] w-28 !rounded-xl" />
              <div className="flex-1">
                <Skeleton className="h-4 w-48" />
                <Skeleton className="mt-2 h-3 w-32" />
              </div>
              <Skeleton className="h-8 w-24" />
            </div>
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="border-t border-line pt-8">
          <p className="max-w-xl text-[17px] leading-relaxed text-muted">
            No recordings yet. They are saved in this browser and stay here until you delete them.
          </p>
          <Button className="mt-5" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
            Start your first recording
          </Button>
        </div>
      ) : visible.length === 0 ? (
        <p className="text-muted">No recordings match “{query}”.</p>
      ) : (
        <ul className="flex flex-col gap-4" data-testid="library">
          {visible.map((r, i) => {
            const open = openId === undefined ? i === 0 : openId === r.id;
            return (
              <li key={r.id}>
                <RecordingRow
                  row={r}
                  open={open}
                  onToggle={() => setOpenId(open ? null : r.id)}
                  onShare={r.rec ? () => share(r.rec!) : undefined}
                />
              </li>
            );
          })}
        </ul>
      )}

      {ended.length > 0 && !q && (
        <EndedLinks>
          {ended.map((link) => (
            <li key={link.slug}>
              <RecordingRow
                row={{
                  id: link.slug,
                  where: 'link',
                  name: link.title,
                  createdAt: new Date(link.createdAt).getTime(),
                  durationMs: link.durationMs,
                  size: link.sizeBytes,
                  link,
                }}
                open={false}
                onToggle={() => {}}
              />
            </li>
          ))}
        </EndedLinks>
      )}

      {sharing && <ShareDialog recording={sharing} onClose={() => setSharing(null)} />}
      {signingIn && (
        <SignInDialog
          onClose={() => setSigningIn(null)}
          onSignedIn={() => {
            const rec = signingIn;
            setSigningIn(null);
            setSharing(rec);
          }}
        />
      )}
    </section>
  );
}

/** Asked once after signing in: what to do about recordings made before. */
function EarlierPrompt({ count }: { count: number }) {
  return (
    <div
      role="region"
      aria-label="Your earlier recordings"
      className="rounded-[20px] border border-line bg-raised/50 px-5 py-4"
    >
      <h3 className="font-semibold tracking-normal">
        Show your {count} earlier {count === 1 ? 'recording' : 'recordings'} on your other devices?
      </h3>
      <p className="mt-1 text-sm text-muted">
        Only the name, date, length and a small picture go to your account. The videos stay on this
        device, and other devices can ask for them while this one is online.
      </p>
      <div className="mt-3 flex gap-2">
        <Button size="sm" variant="ink" onClick={() => answerEarlier('yes')}>
          Yes, show them
        </Button>
        <Button size="sm" onClick={() => answerEarlier('no')}>
          No, keep them here
        </Button>
      </div>
    </div>
  );
}

function EndedLinks({ children }: { children: ReactNode }) {
  return (
    <div className="mt-6">
      <h3 className="mb-3 text-lg font-semibold">Links that stopped working</h3>
      <ul className="flex flex-col gap-3">{children}</ul>
    </div>
  );
}
