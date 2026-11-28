'use client';

import {
  downloadBlob,
  extFor,
  formatBytes,
  formatDuration,
  safeFilename,
  type StoredRecording,
} from '@cuecast/core';
import { Button, Card, Chip, MarkerIcon, SearchIcon, cx } from '@cuecast/ui';
import { useEffect, useMemo, useState } from 'react';
import { deleteRecording, updateRecording, useLibrary } from '@/lib/library';
import { onLibraryChanged, updateLink, useSender } from '@/lib/sender';
import { useSession } from '@/lib/session';
import { toast } from '@/lib/toast';
import { PlayerDialog } from './PlayerDialog';
import { ShareDialog } from './ShareDialog';
import { SignInDialog } from './SignInDialog';
import { useObjectUrl } from './useObjectUrl';

export function Library({ onEmptyStart }: { onEmptyStart?: () => void }) {
  const { loaded, recordings } = useLibrary();
  const [query, setQuery] = useState('');
  const [playing, setPlaying] = useState<StoredRecording | null>(null);
  const [sharing, setSharing] = useState<StoredRecording | null>(null);
  const [signingIn, setSigningIn] = useState<StoredRecording | null>(null);
  const session = useSession();

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? recordings.filter((r) => r.name.toLowerCase().includes(q)) : recordings;
  }, [recordings, query]);

  if (!loaded) {
    return (
      <section className="mt-14" aria-busy="true">
        <div className="h-6 w-48 animate-pulse rounded bg-raised" />
        <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="aspect-[4/3] animate-pulse rounded-card bg-raised" />
          ))}
        </div>
      </section>
    );
  }

  if (recordings.length === 0) return <EmptyLibrary onStart={onEmptyStart} />;

  const share = (rec: StoredRecording) =>
    session.status === 'signed-in' ? setSharing(rec) : setSigningIn(rec);

  return (
    <section className="mt-14" aria-labelledby="lib-title">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="lib-title" className="text-lg font-semibold tracking-tight">
            Your recordings
          </h2>
          <p className="mt-0.5 text-sm text-muted">
            {recordings.length} {recordings.length === 1 ? 'recording' : 'recordings'} in this
            browser
          </p>
        </div>
        <label className="relative">
          <span className="sr-only">Search recordings</span>
          <SearchIcon className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            className="w-64 rounded-ctl border border-line bg-surface py-2 pl-9 pr-3 text-sm placeholder:text-faint"
          />
        </label>
      </div>

      {visible.length === 0 ? (
        <p className="mt-8 text-sm text-muted">No recordings match “{query}”.</p>
      ) : (
        <ul className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3" data-testid="library">
          {visible.map((rec) => (
            <li key={rec.id}>
              <RecordingCard rec={rec} onPlay={() => setPlaying(rec)} onShare={() => share(rec)} />
            </li>
          ))}
        </ul>
      )}
      {playing && <PlayerDialog recording={playing} onClose={() => setPlaying(null)} />}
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

function RecordingCard({
  rec,
  onPlay,
  onShare,
}: {
  rec: StoredRecording;
  onPlay: () => void;
  onShare: () => void;
}) {
  const thumb = useObjectUrl(rec.thumb);
  const [name, setName] = useState(rec.name);
  const sender = useSender();
  const session = useSession();
  const link = sender.links.find((l) => l.localRecordingId === rec.id && l.status === 'active');
  const status = link ? sender.statuses[link.slug] : undefined;
  const sharing = !!link?.keepSharing;
  const error = link ? sender.errors[link.slug] : undefined;

  useEffect(() => setName(rec.name), [rec.name]);

  const commitName = async () => {
    const next = name.trim() || 'Untitled';
    setName(next);
    if (next === rec.name) return;
    await updateRecording(rec.id, { name: next });
    // Keep the link title in step so viewers see the new name.
    if (link) await updateLink(link.slug, { title: next }).catch(() => {});
  };

  return (
    <article
      className={cx(
        'overflow-hidden rounded-card border border-line bg-surface',
        status?.hosted && 'ring-1 ring-ok/30',
      )}
      data-testid="recording-card"
      data-id={rec.id}
    >
      <button
        type="button"
        onClick={onPlay}
        aria-label={`Play ${rec.name}, ${formatDuration(rec.durationMs)}${rec.markers.length ? `, ${rec.markers.length} markers` : ''}`}
        className={cx(
          'relative block aspect-video w-full overflow-hidden',
          !thumb && 'thumb-placeholder',
        )}
      >
        {/* A plain <img>: it's a local blob URL, so next/image has nothing to optimize. */}
        {thumb && <img src={thumb} alt="" className="h-full w-full object-cover" />}
        <span
          aria-hidden="true"
          className="absolute bottom-2 right-2 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[11px] text-white"
        >
          {formatDuration(rec.durationMs)}
        </span>
        {rec.markers.length > 0 && (
          <span
            aria-hidden="true"
            className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] text-white"
          >
            <MarkerIcon width={12} height={12} fill="currentColor" />
            {rec.markers.length}
          </span>
        )}
      </button>
      <div className="p-4">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          maxLength={200}
          aria-label="Recording name"
          className="-mx-1 w-full rounded-md bg-transparent px-1 text-[15px] font-medium"
        />
        <p className="mt-1 font-mono text-xs text-faint">
          {formatBytes(rec.size)} · {extFor(rec.mime).toUpperCase()} ·{' '}
          {new Date(rec.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
        </p>

        {link && sharing && (
          <div
            className="mt-4 rounded-ctl border border-line bg-raised/60 p-3"
            data-testid="share-panel"
          >
            <div className="flex items-center gap-2 text-xs">
              {status?.hosted ? (
                <>
                  <Chip tone="ok">Online</Chip>
                  <span className="text-muted">
                    {status.sending
                      ? `sending to ${status.sending} viewer${status.sending > 1 ? 's' : ''}`
                      : `${link.viewCount} view${link.viewCount === 1 ? '' : 's'}`}
                  </span>
                </>
              ) : (
                <Chip tone="neutral">
                  {sender.leader ? 'Connecting…' : 'Shared from another tab'}
                </Chip>
              )}
            </div>
            <div className="mt-2.5 flex gap-2">
              <input
                readOnly
                value={link.url}
                aria-label="Share link"
                data-testid="share-link"
                className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-xs"
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button
                size="sm"
                onClick={async () => {
                  await navigator.clipboard.writeText(link.url).catch(() => {});
                  toast('Link copied');
                }}
              >
                Copy
              </Button>
            </div>
          </div>
        )}
        {error && <p className="mt-3 text-xs text-warn">{error}</p>}

        <div className="mt-4 flex gap-2">
          {link && sharing ? (
            <>
              <Button variant="ghost" size="sm" onClick={onShare}>
                Link settings
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  updateLink(link.slug, { keepSharing: false }).catch((e: Error) =>
                    toast(e.message, 'error'),
                  )
                }
              >
                Stop sharing
              </Button>
            </>
          ) : (
            <Button variant="ink" size="sm" onClick={onShare}>
              {session.status === 'signed-in' ? 'Share' : 'Share…'}
            </Button>
          )}
          <Button
            variant={sharing ? 'ghost' : 'secondary'}
            size="sm"
            onClick={() => downloadBlob(rec.blob, `${safeFilename(rec.name)}.${extFor(rec.mime)}`)}
          >
            Download
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto"
            onClick={async () => {
              const msg = link
                ? 'Delete this recording from this browser? Its link will stop working until you share it again from a browser that has the file. This cannot be undone.'
                : 'Delete this recording from this browser? This cannot be undone.';
              if (!window.confirm(msg)) return;
              await deleteRecording(rec.id);
              await onLibraryChanged();
            }}
          >
            Delete
          </Button>
        </div>
      </div>
    </article>
  );
}

function EmptyLibrary({ onStart }: { onStart?: (() => void) | undefined }) {
  return (
    <Card className="mt-14 px-10 py-12 text-center">
      <h2 className="text-xl font-semibold tracking-tight">No recordings yet</h2>
      <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-muted">
        Recordings are saved in this browser and never uploaded. Share one by link and it goes
        straight to the viewer.
      </p>
      {onStart && (
        <Button variant="secondary" className="mt-6" onClick={onStart}>
          Start your first recording
        </Button>
      )}
      <div className="mx-auto mt-10 grid max-w-3xl gap-4 text-left sm:grid-cols-3">
        <Feature
          title="Stays on this device"
          body="No account needed to record, replay or download."
        />
        <Feature
          title="Shared peer to peer"
          body="Links send the file browser to browser, never through a server."
        />
        <Feature
          title="Built for agents too"
          body="Pair an AI agent through MCP to record demos with markers."
        />
      </div>
    </Card>
  );
}

function Feature({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-ctl border border-line p-4">
      <p className="text-sm font-medium">{title}</p>
      <p className="mt-1 text-xs leading-relaxed text-muted">{body}</p>
    </div>
  );
}
