'use client';

import { formatBytes, type StoredRecording } from '@cuecast/core';
import { Button, SearchIcon, Skeleton, cx } from '@cuecast/ui';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { getDeviceId } from '@/lib/device';
import { answerEarlier, useRecords } from '@/lib/records';
import { useExtensionRecordings } from '@/lib/extension';
import { useLibrary } from '@/lib/library';
import { useSender } from '@/lib/sender';
import { useSession } from '@/lib/session';
import { useRecorder } from '@/lib/use-recorder';
import { AgentBanner } from '../AgentPrompts';
import { AppFrame } from '../app/AppFrame';
import { RecoveryNotice } from '../RecoveryNotice';
import { ShareDialog } from '../ShareDialog';
import { KeepRecordingsButton } from '../SidePanels';
import { SignInDialog } from '../SignInDialog';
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

/** Recording and every recording and link, on one page. */
export function LibraryApp() {
  const recorder = useRecorder();
  const live = recorder.state !== 'idle' && recorder.state !== 'starting';
  const [query, setQuery] = useState('');

  useEffect(() => {
    document.title = live ? '● Recording · Cuecast' : 'Library · Cuecast';
  }, [live]);

  return (
    <AppFrame
      title="Library"
      recording={live}
      actions={
        <>
          <label className="relative">
            <span className="sr-only">Search recordings</span>
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search recordings"
              className="h-9 w-52 rounded-full border border-line bg-surface pl-9 pr-3 text-sm placeholder:text-faint sm:w-64"
            />
          </label>
          <KeepRecordingsButton />
        </>
      }
    >
      <section aria-label="Recorder" className="flex flex-col gap-3">
        {live ? (
          <>
            {recorder.agent && <AgentBanner agent={recorder.agent} />}
            <LiveRecorder recorder={recorder} />
          </>
        ) : (
          <IdleRecorder recorder={recorder} />
        )}
        <Stats />
      </section>

      {/* Out of reach while recording, so nothing gets deleted by accident. */}
      <div className={cx('mt-7', live && 'opacity-50')} inert={live}>
        {!live && <RecoveryNotice />}
        <Recordings query={query} />
      </div>
    </AppFrame>
  );
}

/** What is going on right now, in one quiet line. */
function Stats() {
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
      className="flex flex-wrap gap-x-6 gap-y-1 px-1 text-[13px] text-muted"
    >
      {stats.map((s) => (
        <li key={s.label} className="flex items-baseline gap-1.5">
          {s.value === null ? (
            <Skeleton className="h-4 w-12" />
          ) : (
            <b className="font-semibold tabular-nums text-ink">{s.value}</b>
          )}
          <span>{s.label}</span>
        </li>
      ))}
    </ul>
  );
}

function Recordings({ query }: { query: string }) {
  const { loaded, recordings } = useLibrary();
  const sender = useSender();
  const session = useSession();
  const asked = useSearchParams().get('show');
  const [filter, setFilter] = useState<Filter>('all');
  // "Shared links" in the menu opens the library on that filter.
  useEffect(() => setFilter(asked === 'shared' ? 'shared' : 'all'), [asked]);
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
  const test = FILTERS.find((f) => f.id === filter)!.test;
  const visible = rows.filter((r) => test(r) && (!q || r.name.toLowerCase().includes(q)));
  const share = (rec: StoredRecording) =>
    session.status === 'signed-in' ? setSharing(rec) : setSigningIn(rec);
  const loadedAll =
    loaded &&
    extension.installed !== undefined &&
    (session.status !== 'signed-in' || recordsLoaded);

  return (
    <section aria-labelledby="lib-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="lib-title" className="text-base font-semibold tracking-[-0.01em]">
          Your recordings
        </h2>
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cx(
                'h-8 rounded-full px-3.5 text-[13px] font-medium',
                filter === f.id
                  ? 'bg-ink text-bg'
                  : 'border border-line text-muted hover:bg-raised hover:text-ink',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {session.status === 'signed-in' && sender.linksError && (
        <div role="status" className="rounded-2xl bg-warn-soft px-5 py-4 text-warn">
          <h3 className="font-semibold tracking-normal">Can&apos;t reach Cuecast right now</h3>
          <p className="mt-1 text-sm">
            Your recordings are safe in this browser. Link details may be out of date; retrying…
          </p>
        </div>
      )}

      {pending > 0 && <EarlierPrompt count={pending} />}

      {!loadedAll ? (
        <div
          aria-busy="true"
          className="divide-y divide-line overflow-hidden rounded-2xl border border-line"
        >
          <span className="sr-only" role="status">
            Loading your recordings…
          </span>
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-4 p-3.5">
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
        <div className="rounded-2xl border border-dashed border-line px-6 py-12 text-center">
          <h3 className="text-lg font-semibold tracking-normal">Start your first recording</h3>
          <p className="mx-auto mt-2 max-w-md text-muted">
            No recordings yet. They are saved in this browser and stay here until you delete them.
          </p>
          <Button className="mt-5" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
            Choose what to record
          </Button>
        </div>
      ) : visible.length === 0 ? (
        <p className="rounded-2xl border border-line px-6 py-10 text-center text-muted">
          {q ? <>No recordings match “{query}”.</> : <>Nothing here yet.</>}
        </p>
      ) : (
        <ul
          className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface"
          data-testid="library"
        >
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
      className="rounded-2xl border border-line bg-raised/50 px-5 py-4"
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
    <div className="mt-4">
      <h3 className="mb-3 text-sm font-semibold text-muted">Links that stopped working</h3>
      <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line">
        {children}
      </ul>
    </div>
  );
}
