'use client';

import {
  downloadBlob,
  extFor,
  formatBytes,
  formatDuration,
  safeFilename,
  type StoredRecording,
} from '@cuecast/core';
import type { Marker } from '@cuecast/protocol';
import { Button, Chip, PencilIcon, Skeleton, cx } from '@cuecast/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { loadExtensionRecording, useExtensionRecordings } from '@/lib/extension';
import { useLibrary } from '@/lib/library';
import { useSender } from '@/lib/sender';
import { useSession } from '@/lib/session';
import { AppFrame } from '../app/AppFrame';
import { useObjectUrl } from '../useObjectUrl';
import { Player, usePlayback } from '../Player';
import { ShareDialog } from '../ShareDialog';
import { SignInDialog } from '../SignInDialog';
import {
  ExpirySelect,
  LinkSwitches,
  confirmDeleteRecording,
  confirmRevoke,
  copyLink,
  download,
  lastViewed,
  rename,
  shortDate,
} from './actions';

/** One recording: watch it, and manage the link that shares it. */
export function RecordingPage({ id }: { id: string }) {
  const { loaded, recordings } = useLibrary();
  const rec = recordings.find((r) => r.id === id);

  useEffect(() => {
    if (rec) document.title = `${rec.name} · Cuecast`;
  }, [rec]);

  return (
    <>
      {rec ? (
        <Recording rec={rec} />
      ) : (
        <AppFrame title="Recording" back={{ href: '/library', label: 'Library' }}>
          <div className="py-2">
            {!loaded ? (
              <div aria-busy="true">
                <span className="sr-only" role="status">
                  Loading the recording…
                </span>
                <Skeleton className="aspect-video w-full max-w-3xl !rounded-[20px]" />
                <Skeleton className="mt-5 h-8 w-72" />
              </div>
            ) : (
              <>
                <h2 className="text-2xl font-semibold tracking-[-0.02em]">
                  That recording isn&apos;t in this browser
                </h2>
                <p className="mt-3 max-w-xl text-muted">
                  Recordings stay in the browser that made them. It may have been deleted, or it
                  lives somewhere else.
                </p>
                <Link
                  href="/library"
                  className="mt-6 inline-flex h-10 items-center rounded-full bg-ink px-5 text-sm font-semibold text-bg"
                >
                  Back to your library
                </Link>
              </>
            )}
          </div>
        </AppFrame>
      )}
    </>
  );
}

function Recording({ rec }: { rec: StoredRecording }) {
  const sender = useSender();
  const playback = usePlayback();
  const [name, setName] = useState(rec.name);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => setName(rec.name), [rec.name]);
  const link = sender.links.find((l) => l.localRecordingId === rec.id && l.status === 'active');

  return (
    <AppFrame title="Recording" back={{ href: '/library', label: 'Library' }}>
      <div className="mb-5">
        {/* Click the title to rename it: the pencil says so. */}
        <div className="group relative">
          <input
            ref={nameRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={async () => setName(await rename(rec, link, name))}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            maxLength={200}
            aria-label="Recording name"
            title="Click to rename"
            className="-mx-3 w-[calc(100%+1.5rem)] rounded-2xl bg-transparent px-3 py-1 pr-12 text-2xl font-bold tracking-[-0.04em] text-ellipsis hover:bg-surface focus:bg-surface sm:text-3xl"
          />
          <PencilIcon
            width={20}
            height={20}
            className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-faint group-hover:text-ink"
          />
        </div>
        <p className="mt-1 text-muted">
          {new Date(rec.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}{' '}
          · {formatDuration(rec.durationMs)} · {formatBytes(rec.size)}
        </p>
      </div>

      <section aria-label="Player" className="flex flex-wrap items-stretch gap-5">
        <Player
          playback={playback}
          blob={rec.blob}
          markers={rec.markers}
          durationMs={rec.durationMs}
          className="min-w-0 flex-[999_1_640px] self-start"
        />
        <ChapterCard markers={rec.markers} currentMs={playback.currentMs} onSeek={playback.seek} />
      </section>

      <div className="mt-5 flex flex-wrap items-start gap-5">
        <SharePanel rec={rec} />
        <OtherRecordings currentId={rec.id} />
      </div>
    </AppFrame>
  );
}

/** White card beside the player: the chapters the recording was marked with. */
function ChapterCard({
  markers,
  currentMs,
  onSeek,
}: {
  markers: Marker[];
  currentMs: number;
  onSeek: (ms: number) => void;
}) {
  const active = markers.reduce((acc, m, i) => (m.atMs <= currentMs ? i : acc), -1);
  return (
    <section
      aria-labelledby="chapters-title"
      className="flex min-w-0 flex-[1_1_300px] flex-col gap-1.5 rounded-card border border-line bg-surface p-5"
    >
      <h2 id="chapters-title" className="px-1 pb-2 text-lg font-bold">
        Chapters
      </h2>
      {markers.length === 0 ? (
        <p className="px-1 text-sm leading-relaxed text-muted">
          No chapters. Add a marker while recording, or ask your agent to, and each part shows up
          here.
        </p>
      ) : (
        <ol className="flex flex-col gap-1">
          {markers.map((m, i) => (
            <li key={`${m.atMs}-${i}`}>
              <button
                type="button"
                aria-current={i === active ? 'true' : undefined}
                onClick={() => onSeek(m.atMs)}
                className={cx(
                  'flex min-h-11 w-full items-center gap-3.5 rounded-full px-3.5 text-left',
                  i === active ? 'bg-ink text-bg' : 'hover:bg-raised',
                )}
              >
                <span className="font-mono text-[13px] opacity-75">{formatDuration(m.atMs)}</span>
                <span className="font-semibold">{m.label}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function SharePanel({ rec }: { rec: StoredRecording }) {
  const sender = useSender();
  const session = useSession();
  const router = useRouter();
  const [dialog, setDialog] = useState<'share' | 'sign-in' | null>(null);
  const link = sender.links.find((l) => l.localRecordingId === rec.id && l.status === 'active');
  const status = link ? sender.statuses[link.slug] : undefined;
  const online = !!link && (link.online || !!status?.hosted);
  const error = link ? sender.errors[link.slug] : undefined;
  const row = 'flex items-center justify-between border-b border-line py-3 text-sm last:border-b-0';

  const deleteButton = (
    <Button
      variant="danger"
      size="sm"
      onClick={async () => {
        if (await confirmDeleteRecording(rec, link)) router.push('/library');
      }}
    >
      Delete recording
    </Button>
  );

  return (
    <section
      aria-label="Sharing"
      className="min-w-0 flex-[999_1_560px] overflow-hidden rounded-card border border-line bg-surface"
    >
      <div className="flex flex-col gap-3.5 px-6 py-5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-xl font-bold">Share</h2>
          <Chip tone={online ? 'ok' : 'neutral'}>
            {!link ? 'Private' : online ? 'Online' : sender.leader ? 'Connecting…' : 'Offline'}
          </Chip>
        </div>
        {link ? (
          <>
            <div className="flex items-center gap-2.5 rounded-full border border-line py-1 pl-[18px] pr-1">
              <input
                readOnly
                value={link.url}
                aria-label="Share link"
                data-testid="share-link"
                onFocus={(e) => e.currentTarget.select()}
                className="min-w-0 flex-1 bg-transparent font-mono text-[12.5px] outline-none"
              />
              <Button variant="ink" className="h-[38px]" onClick={() => void copyLink(link.url)}>
                Copy link
              </Button>
            </div>
            <p className="text-[13px] text-faint">
              Plays straight from this browser while Cuecast is open here.
            </p>
            {error && <p className="text-[13px] text-warn">{error}</p>}
          </>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="max-w-md text-sm leading-relaxed text-muted">
              Only you can see this recording. Share it to get a link that plays straight from this
              browser.
            </p>
            <Button
              variant="ink"
              onClick={() => setDialog(session.status === 'signed-in' ? 'share' : 'sign-in')}
            >
              {session.status === 'signed-in' ? 'Share' : 'Share…'}
            </Button>
          </div>
        )}
      </div>

      {link && (
        <div className="border-t border-line px-6 py-1.5">
          <LinkSwitches link={link} local className={row} />
          <div className={row}>
            <span className="font-medium">Expires</span>
            <ExpirySelect link={link} />
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-7 border-t border-line px-6 py-5">
        {link && (
          <dl className="flex gap-7">
            {[
              { label: 'views', value: String(link.viewCount) },
              { label: 'watching', value: String(status?.sending ?? 0) },
              { label: 'last viewed', value: lastViewed(link.lastViewedAt) },
            ].map((s) => (
              <div key={s.label} className="flex flex-col-reverse">
                <dt className="text-[13px] text-faint">{s.label}</dt>
                <dd className="text-[28px] font-bold leading-none tracking-[-0.04em] tabular-nums">
                  {s.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          {link && (
            <Button variant="danger" size="sm" onClick={() => confirmRevoke(link.slug)}>
              Revoke link
            </Button>
          )}
          <Button size="sm" onClick={() => download(rec)}>
            Download
          </Button>
          {deleteButton}
        </div>
      </div>

      {dialog === 'share' && <ShareDialog recording={rec} onClose={() => setDialog(null)} />}
      {dialog === 'sign-in' && (
        <SignInDialog onClose={() => setDialog(null)} onSignedIn={() => setDialog('share')} />
      )}
    </section>
  );
}

/** Jump to another recording without going back to the library. */
function OtherRecordings({ currentId }: { currentId: string }) {
  const { recordings } = useLibrary();
  const sender = useSender();
  const [query, setQuery] = useState('');
  const bytes = recordings.reduce((n, r) => n + r.size, 0);
  const q = query.trim().toLowerCase();
  const shown = q ? recordings.filter((r) => r.name.toLowerCase().includes(q)) : recordings;

  return (
    <nav
      aria-label="Your recordings"
      className="flex min-w-0 flex-[1_1_320px] flex-col gap-2.5 rounded-card border border-line bg-surface p-[18px]"
    >
      <div className="flex items-baseline justify-between px-1">
        <h2 className="text-base font-semibold tracking-normal">Your recordings</h2>
        <span className="text-[13px] text-faint">
          {recordings.length} · {formatBytes(bytes)}
        </span>
      </div>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Search recordings"
        placeholder="Search recordings"
        className="h-[38px] rounded-full border border-line bg-bg px-3.5 text-sm placeholder:text-faint"
      />
      <ul className="flex flex-col gap-1.5">
        {shown.map((r) => {
          const link = sender.links.find(
            (l) => l.localRecordingId === r.id && l.status === 'active',
          );
          const online = !!link && (link.online || !!sender.statuses[link.slug]?.hosted);
          const current = r.id === currentId;
          return (
            <li key={r.id}>
              <Link
                href={`/library/${r.id}`}
                aria-current={current ? 'page' : undefined}
                className={cx(
                  'flex items-center gap-3 rounded-[14px] border p-2',
                  current ? 'border-line bg-raised' : 'border-transparent hover:bg-raised',
                )}
              >
                <span className="relative h-[47px] w-[84px] shrink-0 overflow-hidden rounded-lg thumb-placeholder">
                  <Thumb blob={r.thumb} />
                  <span className="absolute bottom-0.5 right-1.5 font-mono text-[10.5px] text-white drop-shadow">
                    {formatDuration(r.durationMs)}
                  </span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{r.name}</span>
                  <span className="block text-[12.5px] text-faint">{shortDate(r.createdAt)}</span>
                </span>
                <span className={cx('text-xs font-semibold', online ? 'text-ok' : 'text-faint')}>
                  {!link ? 'Private' : online ? 'Online' : 'Offline'}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function Thumb({ blob }: { blob: Blob | null }) {
  const url = useObjectUrl(blob);
  return url ? <img src={url} alt="" className="h-full w-full object-cover" /> : null;
}

/** A recording that lives in the Chrome extension, read from it and played here. */
export function ExtensionRecordingPage({ id }: { id: string }) {
  const ext = useExtensionRecordings();
  const rec = ext.recordings.find((r) => r.id === id);
  const playback = usePlayback();
  const [blob, setBlob] = useState<Blob | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (rec) document.title = `${rec.name} · Cuecast`;
  }, [rec]);
  useEffect(() => {
    if (!rec) return;
    let alive = true;
    loadExtensionRecording(rec, (f) => alive && setProgress(f)).then(
      (b) => alive && setBlob(b),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [rec]);

  const missing = ext.installed === false || (ext.installed && !rec && !ext.error);
  return (
    <AppFrame title="Recording" back={{ href: '/library', label: 'Library' }}>
      {rec ? (
        <div className="mb-5">
          <h2 className="truncate text-2xl font-bold tracking-[-0.04em] sm:text-3xl">{rec.name}</h2>
          <p className="mt-1 text-muted">
            {new Date(rec.createdAt).toLocaleString([], {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}{' '}
            · {formatDuration(rec.durationMs)} · {formatBytes(rec.size)} · in the Chrome extension
          </p>
        </div>
      ) : missing ? (
        <div>
          <h2 className="text-2xl font-semibold tracking-[-0.02em]">
            That recording isn&apos;t here
          </h2>
          <p className="mt-3 max-w-xl text-muted">
            {ext.installed === false
              ? 'It lives in the Cuecast Chrome extension, which isn’t installed in this browser. Open this link in the browser where you recorded it.'
              : 'The Cuecast extension in this browser doesn’t have it. It may have been deleted, or it was recorded in another browser.'}
          </p>
        </div>
      ) : (
        <div aria-busy="true" className="w-full">
          <span className="sr-only" role="status">
            Looking for the recording in the extension…
          </span>
          <Skeleton className="h-10 w-80" />
          <Skeleton className="mt-3 h-4 w-56" />
        </div>
      )}

      {rec && (
        <section aria-label="Player" className="flex flex-wrap items-stretch gap-5">
          {blob ? (
            <Player
              playback={playback}
              blob={blob}
              markers={rec.markers}
              durationMs={rec.durationMs}
              className="min-w-0 flex-[999_1_640px] self-start"
            />
          ) : (
            <div className="grid aspect-video min-w-0 flex-[999_1_640px] place-items-center self-start rounded-[20px] border border-line bg-black text-white">
              {error ? (
                <p role="alert" className="px-6 text-center text-sm">
                  {error}
                </p>
              ) : (
                <div role="status" className="flex w-60 flex-col items-center gap-3 text-sm">
                  Loading from the extension… {Math.round(progress * 100)}%
                  <span className="h-1 w-full overflow-hidden rounded-full bg-white/20">
                    <span
                      className="block h-full bg-white"
                      style={{ width: `${Math.round(progress * 100)}%` }}
                    />
                  </span>
                </div>
              )}
            </div>
          )}
          <ChapterCard
            markers={rec.markers}
            currentMs={playback.currentMs}
            onSeek={playback.seek}
          />
          <div className="flex basis-full flex-wrap items-center justify-between gap-3 text-sm text-muted">
            <p>
              This video stays in the Cuecast extension. Share, rename or delete it from the{' '}
              <Link href="/library" className="font-medium text-ink underline underline-offset-4">
                library
              </Link>
              .
            </p>
            {blob && (
              <Button
                size="sm"
                onClick={() => downloadBlob(blob, `${safeFilename(rec.name)}.${extFor(rec.mime)}`)}
              >
                Download
              </Button>
            )}
          </div>
        </section>
      )}
    </AppFrame>
  );
}
