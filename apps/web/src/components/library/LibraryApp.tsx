'use client';

import { formatBytes, formatDuration, type StoredRecording } from '@cuecast/core';
import { Button, Skeleton, cx } from '@cuecast/ui';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { getDeviceId } from '@/lib/device';
import { answerEarlier, useRecords } from '@/lib/records';
import { useExtensionRecordings } from '@/lib/extension';
import { useLibrary } from '@/lib/library';
import { useSearch } from '@/lib/search';
import { useSender } from '@/lib/sender';
import { useSession } from '@/lib/session';
import { useRecorder } from '@/lib/use-recorder';
import { AgentBanner } from '../AgentPrompts';
import { AppFrame } from '../app/AppFrame';
import { RecoveryNotice } from '../RecoveryNotice';
import { ShareDialog } from '../ShareDialog';
import { SignInDialog } from '../SignInDialog';
import { useObjectUrl } from '../useObjectUrl';
import { IdleRecorder, LiveRecorder } from './RecordBar';
import { RecordingRow } from './RecordingRow';
import { buildRows, type LibraryRow } from './rows';

type Filter = 'all' | 'here' | 'elsewhere' | 'shared';

const FILTERS: { id: Filter; label: string; test: (r: LibraryRow) => boolean }[] = [
  { id: 'all', label: 'All', test: () => true },
  {
    id: 'here',
    label: 'On this device',
    test: (r) => r.where === 'here' || r.where === 'extension',
  },
  {
    id: 'elsewhere',
    label: 'Other devices',
    test: (r) => r.where === 'elsewhere' || r.where === 'gone',
  },
  { id: 'shared', label: 'Shared', test: (r) => !!r.link },
];

const card = 'rounded-[28px] bg-surface';

/** Everything the library knows, one row per recording, and whether it has all arrived. */
function useRows() {
  const { loaded, recordings } = useLibrary();
  const sender = useSender();
  const session = useSession();
  const extension = useExtensionRecordings();
  const { records, pending, loaded: recordsLoaded } = useRecords();
  const built = useMemo(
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
  const loadedAll =
    loaded &&
    extension.installed !== undefined &&
    (session.status !== 'signed-in' || recordsLoaded);
  return { ...built, loadedAll, pending, sender, session, recordings, extension };
}

/** Recording and every recording and link, on one page. */
export function LibraryApp() {
  const recorder = useRecorder();
  const live = recorder.state !== 'idle' && recorder.state !== 'starting';
  const data = useRows();

  useEffect(() => {
    document.title = live ? '● Recording · Cuecast' : 'Library · Cuecast';
  }, [live]);

  return (
    <AppFrame title="Library" showTitle={false} recording={live}>
      <section aria-label="Recorder" className="flex flex-col gap-4">
        {live ? (
          <>
            {recorder.agent && <AgentBanner agent={recorder.agent} />}
            <LiveRecorder recorder={recorder} />
          </>
        ) : (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
            <div className={cx(card, 'flex flex-col gap-5 p-7')}>
              <div>
                <p className="text-sm text-muted">New recording</p>
                <p className="mt-2 text-[28px] font-bold leading-tight tracking-[-0.03em]">
                  Ready when you are
                </p>
                <p className="mt-1 text-sm text-faint">Your video stays on this device.</p>
              </div>
              <IdleRecorder recorder={recorder} />
            </div>
            <Latest data={data} />
          </div>
        )}
      </section>

      {/* Out of reach while recording, so nothing gets deleted by accident. */}
      <div className={cx('mt-10', live && 'opacity-50')} inert={live}>
        {!live && <RecoveryNotice />}
        <Recordings data={data} />
      </div>
    </AppFrame>
  );
}

/** The newest recording, large, with what is going on right now. */
function Latest({ data }: { data: ReturnType<typeof useRows> }) {
  const { rows, loadedAll, sender, recordings, extension } = data;
  const latest = rows.find((r) => r.where === 'here' || r.where === 'extension') ?? rows[0];
  const blobThumb = useObjectUrl(latest?.rec?.thumb ?? null);
  const thumb = blobThumb ?? latest?.ext?.thumb ?? latest?.record?.thumbnail ?? null;
  const watching = Object.values(sender.statuses).reduce((n, s) => n + s.sending, 0);
  const views = sender.links.reduce((n, l) => n + l.viewCount, 0);
  const here = new Set(recordings.map((r) => r.id));
  const bytes =
    recordings.reduce((n, r) => n + r.size, 0) +
    extension.recordings.filter((r) => !here.has(r.id)).reduce((n, r) => n + r.size, 0);
  const stats = [
    { value: String(watching), label: 'watching' },
    { value: String(views), label: views === 1 ? 'view' : 'views' },
    { value: formatBytes(bytes), label: 'on device' },
  ];
  const href = latest?.rec
    ? `/library/${latest.rec.id}`
    : latest?.ext
      ? `/library/ext/${latest.ext.id}`
      : null;

  return (
    <div className={cx(card, 'flex flex-col gap-6 p-5 sm:flex-row sm:items-center')}>
      <div className="relative aspect-[16/10] w-full overflow-hidden rounded-[22px] thumb-placeholder sm:w-[46%] sm:shrink-0">
        {thumb && <img src={thumb} alt="" className="h-full w-full object-cover" />}
        {!loadedAll ? (
          <Skeleton className="absolute inset-0 !rounded-none" />
        ) : (
          !latest && (
            <span className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-white/70">
              Your first recording will show here
            </span>
          )
        )}
        {latest && (
          <span className="absolute bottom-2.5 right-2.5 rounded-full bg-black/45 px-3 py-1 font-mono text-[13px] text-white backdrop-blur-sm">
            {formatDuration(latest.durationMs)}
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col items-center gap-4 text-center">
        <div className="min-w-0 max-w-full">
          <p className="text-sm text-muted">
            {latest ? 'Latest recording' : 'Nothing recorded yet'}
          </p>
          <p className="mt-1 truncate text-2xl font-bold tracking-[-0.03em]">
            {latest?.name ?? 'Press record to start'}
          </p>
        </div>
        <ul aria-label="Right now" data-testid="live-strip" className="flex gap-3">
          {stats.map((s) => (
            <li key={s.label} className="flex flex-col items-center gap-1.5">
              <span className="grid h-14 min-w-14 place-items-center rounded-full bg-raised px-3 text-[15px] font-semibold tabular-nums">
                {s.value}
              </span>
              <span className="text-xs text-faint">{s.label}</span>
            </li>
          ))}
        </ul>
        {href && (
          <Link
            href={href}
            className="inline-flex h-11 w-full max-w-[240px] items-center justify-center rounded-full bg-ink px-6 text-sm font-semibold text-bg hover:opacity-85"
          >
            Watch
          </Link>
        )}
      </div>
    </div>
  );
}

function Recordings({ data }: { data: ReturnType<typeof useRows> }) {
  const { rows, ended, loadedAll, pending, sender, session } = data;
  const query = useSearch();
  const asked = useSearchParams().get('show');
  const [filter, setFilter] = useState<Filter>('all');
  // "Shared links" in the menu opens the library on that filter.
  useEffect(() => setFilter(asked === 'shared' ? 'shared' : 'all'), [asked]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [sharing, setSharing] = useState<StoredRecording | null>(null);
  const [signingIn, setSigningIn] = useState<StoredRecording | null>(null);

  const q = query.trim().toLowerCase();
  const test = FILTERS.find((f) => f.id === filter)!.test;
  const visible = rows.filter((r) => test(r) && (!q || r.name.toLowerCase().includes(q)));
  const share = (rec: StoredRecording) =>
    session.status === 'signed-in' ? setSharing(rec) : setSigningIn(rec);

  return (
    <section aria-labelledby="lib-title" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="lib-title" className="text-2xl font-bold tracking-[-0.03em]">
          Library
        </h1>
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cx(
                'h-10 rounded-full px-4 text-sm',
                filter === f.id ? 'bg-surface font-semibold' : 'text-muted hover:text-ink',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {session.status === 'signed-in' && sender.linksError && (
        <div role="status" className="rounded-3xl bg-warn-soft px-5 py-4 text-warn">
          <h3 className="font-semibold tracking-normal">Can&apos;t reach Cuecast right now</h3>
          <p className="mt-1 text-sm">
            Your recordings are safe in this browser. Link details may be out of date; retrying…
          </p>
        </div>
      )}

      {pending > 0 && <EarlierPrompt count={pending} />}

      {!loadedAll ? (
        <div aria-busy="true" className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          <span className="sr-only" role="status">
            Loading your recordings…
          </span>
          {[0, 1, 2].map((i) => (
            <div key={i} className={cx(card, 'p-3')}>
              <Skeleton className="aspect-[16/10] w-full !rounded-[22px]" />
              <Skeleton className="mx-2 mt-4 h-5 w-40" />
              <Skeleton className="mx-2 mt-2 h-3 w-28" />
            </div>
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className={cx(card, 'px-6 py-14 text-center')}>
          <h2 className="text-xl font-semibold tracking-normal">Start your first recording</h2>
          <p className="mx-auto mt-2 max-w-md text-muted">
            No recordings yet. They are saved in this browser and stay here until you delete them.
          </p>
          <Button
            className="mt-5"
            variant="ink"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          >
            Choose what to record
          </Button>
        </div>
      ) : visible.length === 0 ? (
        <p className={cx(card, 'px-6 py-12 text-center text-muted')}>
          {q ? <>No recordings match “{query}”.</> : <>Nothing here yet.</>}
        </p>
      ) : (
        <ul className="grid items-start gap-5 sm:grid-cols-2 xl:grid-cols-3" data-testid="library">
          {visible.map((r) => {
            const open = openId === r.id;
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
    <div role="region" aria-label="Your earlier recordings" className={cx(card, 'px-6 py-5')}>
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
    <div className="mt-4">
      <h2 className="mb-3 text-sm font-semibold text-muted">Links that stopped working</h2>
      <ul className="grid items-start gap-5 sm:grid-cols-2 xl:grid-cols-3">{children}</ul>
    </div>
  );
}
