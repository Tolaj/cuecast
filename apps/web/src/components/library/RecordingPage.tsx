'use client';

import { formatBytes, formatDuration, type StoredRecording } from '@cuecast/core';
import { Button, Chip, Skeleton } from '@cuecast/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useLibrary } from '@/lib/library';
import { useSender } from '@/lib/sender';
import { useSession } from '@/lib/session';
import { AppShell } from '../AppShell';
import { Chapters } from '../MarkerTrack';
import { Player, usePlayback } from '../Player';
import { ShareDialog } from '../ShareDialog';
import { SignInDialog } from '../SignInDialog';
import { AppHeader, Hero } from '../SiteHeader';
import {
  ExpirySelect,
  LinkSwitches,
  confirmDeleteRecording,
  confirmRevoke,
  copyLink,
  download,
  lastViewed,
  rename,
} from './actions';

/** One recording: watch it, and manage the link that shares it. */
export function RecordingPage({ id }: { id: string }) {
  const { loaded, recordings } = useLibrary();
  const rec = recordings.find((r) => r.id === id);

  useEffect(() => {
    if (rec) document.title = `${rec.name} · Cuecast`;
  }, [rec]);

  return (
    <AppShell>
      {rec ? (
        <Recording rec={rec} />
      ) : (
        <>
          <Hero header={<AppHeader />}>
            <div id="main" tabIndex={-1} className="py-8 outline-none">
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
                  <h1 className="text-4xl font-bold">That recording isn&apos;t in this browser</h1>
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
          </Hero>
          <main />
        </>
      )}
    </AppShell>
  );
}

function Recording({ rec }: { rec: StoredRecording }) {
  const sender = useSender();
  const router = useRouter();
  const playback = usePlayback();
  const [name, setName] = useState(rec.name);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => setName(rec.name), [rec.name]);
  const link = sender.links.find((l) => l.localRecordingId === rec.id && l.status === 'active');

  return (
    <>
      <Hero header={<AppHeader breadcrumb={rec.name} />}>
        <div
          id="main"
          tabIndex={-1}
          className="grid grid-cols-[minmax(0,1fr)] gap-6 outline-none lg:grid-cols-[minmax(0,1fr)_340px]"
        >
          <div className="flex min-w-0 flex-col gap-5">
            <Player
              playback={playback}
              blob={rec.blob}
              markers={rec.markers}
              durationMs={rec.durationMs}
            />
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="min-w-[min(100%,320px)] flex-1">
                <h1 className="sr-only">{rec.name}</h1>
                <input
                  ref={nameRef}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={async () => setName(await rename(rec, link, name))}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                  maxLength={200}
                  aria-label="Recording name"
                  className="-mx-1 w-full rounded-md bg-transparent px-1 text-2xl font-bold tracking-[-0.04em] text-ellipsis sm:text-4xl"
                />
                <p className="mt-1 text-muted">
                  {new Date(rec.createdAt).toLocaleString([], {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}{' '}
                  · {formatDuration(rec.durationMs)} · {formatBytes(rec.size)}
                </p>
              </div>
              <div className="flex gap-2">
                <Button onClick={() => nameRef.current?.select()}>Rename</Button>
                <Button onClick={() => download(rec)}>Download</Button>
              </div>
            </div>
          </div>
          <SharePanel rec={rec} />
        </div>
      </Hero>

      <main className="mx-auto flex max-w-[1248px] flex-col gap-8 px-6 py-10">
        <Chapters markers={rec.markers} currentMs={playback.currentMs} onSeek={playback.seek} />
        <div className="flex flex-wrap gap-2">
          {link && (
            <Button variant="danger" onClick={() => confirmRevoke(link.slug)}>
              Revoke link
            </Button>
          )}
          <Button
            variant="danger"
            onClick={async () => {
              if (await confirmDeleteRecording(rec, link)) router.push('/library');
            }}
          >
            Delete recording
          </Button>
        </div>
      </main>
    </>
  );
}

function SharePanel({ rec }: { rec: StoredRecording }) {
  const sender = useSender();
  const session = useSession();
  const [dialog, setDialog] = useState<'share' | 'sign-in' | null>(null);
  const link = sender.links.find((l) => l.localRecordingId === rec.id && l.status === 'active');
  const status = link ? sender.statuses[link.slug] : undefined;
  const online = !!link && (link.online || !!status?.hosted);
  const error = link ? sender.errors[link.slug] : undefined;

  return (
    <aside
      aria-label="Sharing"
      className="on-white flex flex-col gap-3.5 self-start rounded-[20px] bg-surface p-5"
    >
      <div className="flex items-baseline justify-between">
        <h2 className="text-xl font-bold">Share</h2>
        <Chip tone={online ? 'ok' : 'neutral'}>
          {!link ? 'Private' : online ? 'Online' : sender.leader ? 'Connecting…' : 'Offline'}
        </Chip>
      </div>

      {link ? (
        <>
          <input
            readOnly
            value={link.url}
            aria-label="Share link"
            data-testid="share-link"
            onFocus={(e) => e.currentTarget.select()}
            className="h-11 rounded-full bg-raised px-4 font-mono text-xs"
          />
          <Button variant="ink" className="h-11" onClick={() => void copyLink(link.url)}>
            Copy link
          </Button>
          <LinkSwitches
            link={link}
            local
            className="flex items-center justify-between border-t border-line pt-3.5 text-sm"
          />
          <div className="flex items-center justify-between border-t border-line pt-3.5 text-sm">
            <span className="font-medium">Expires</span>
            <ExpirySelect link={link} />
          </div>
          {error && <p className="text-[13px] text-warn">{error}</p>}
          <dl className="flex gap-7 border-t border-line pt-4">
            {[
              { label: 'views', value: String(link.viewCount) },
              { label: 'watching', value: String(status?.sending ?? 0) },
              { label: 'last viewed', value: lastViewed(link.lastViewedAt) },
            ].map((s) => (
              <div key={s.label} className="flex flex-col-reverse">
                <dt className="text-[13px] text-faint">{s.label}</dt>
                <dd className="text-2xl font-bold tabular-nums">{s.value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-[13px] text-faint">
            The video goes straight from this browser. Keep Cuecast open so viewers can watch.
          </p>
        </>
      ) : (
        <>
          <p className="text-sm leading-relaxed text-muted">
            Only you can see this recording. Share it to get a link that plays straight from this
            browser.
          </p>
          <Button
            variant="ink"
            className="h-11"
            onClick={() => setDialog(session.status === 'signed-in' ? 'share' : 'sign-in')}
          >
            {session.status === 'signed-in' ? 'Share' : 'Share…'}
          </Button>
        </>
      )}

      {dialog === 'share' && <ShareDialog recording={rec} onClose={() => setDialog(null)} />}
      {dialog === 'sign-in' && (
        <SignInDialog onClose={() => setDialog(null)} onSignedIn={() => setDialog('share')} />
      )}
    </aside>
  );
}
