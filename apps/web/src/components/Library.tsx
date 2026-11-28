'use client';

import {
  downloadBlob,
  extFor,
  formatBytes,
  formatDuration,
  safeFilename,
  type StoredRecording,
} from '@cuecast/core';
import { Button, Chip, MarkerIcon, PlayIcon, SearchIcon, Skeleton, cx } from '@cuecast/ui';
import { useEffect, useMemo, useState } from 'react';
import { deleteRecording, updateRecording, useLibrary } from '@/lib/library';
import { onLibraryChanged, updateLink, useSender } from '@/lib/sender';
import { useSession } from '@/lib/session';
import { toast } from '@/lib/toast';
import { NowPlaying } from './NowPlaying';
import { ShareDialog } from './ShareDialog';
import { SignInDialog } from './SignInDialog';
import { KeepRecordingsButton, StorageLine } from './SidePanels';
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
      <section className="mt-24" aria-busy="true" aria-label="Loading your recordings">
        <Skeleton className="h-8 w-60" />
        <Skeleton className="mt-3 h-4 w-48" />
        <div className="mt-8 grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i}>
              <Skeleton className="aspect-video w-full !rounded-[18px]" />
              <Skeleton className="mt-4 h-4 w-3/5" />
              <Skeleton className="mt-2 h-3 w-2/5" />
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (recordings.length === 0) return <EmptyLibrary onStart={onEmptyStart} />;

  const share = (rec: StoredRecording) =>
    session.status === 'signed-in' ? setSharing(rec) : setSigningIn(rec);

  return (
    <section className="mt-24" aria-labelledby="lib-title">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="lib-title" className="text-[28px] font-semibold leading-tight">
            Your recordings{' '}
            <span
              className="tabular-nums text-faint"
              aria-label={`, ${recordings.length} in this browser`}
            >
              {recordings.length}
            </span>
          </h2>
          <div className="mt-1">
            <StorageLine />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <KeepRecordingsButton />
          <label className="relative">
            <span className="sr-only">Search recordings</span>
            <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search"
              className="h-10 w-64 rounded-full bg-surface pl-10 pr-4 text-sm placeholder:text-faint"
            />
          </label>
        </div>
      </div>

      {playing ? (
        <NowPlaying
          recording={playing}
          others={recordings.filter((r) => r.id !== playing.id)}
          onSelect={setPlaying}
          onShare={share}
          onClose={() => setPlaying(null)}
        />
      ) : visible.length === 0 ? (
        <p className="mt-8 text-sm text-muted">No recordings match “{query}”.</p>
      ) : (
        <ul
          className="mt-8 grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3"
          data-testid="library"
        >
          {visible.map((rec) => (
            <li key={rec.id}>
              <RecordingCard rec={rec} onPlay={() => setPlaying(rec)} onShare={() => share(rec)} />
            </li>
          ))}
        </ul>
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

const REVEAL =
  'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100';
const OVERLAY_BTN =
  'h-8 rounded-full bg-black/60 px-3 text-xs font-medium text-white backdrop-blur transition hover:bg-black/80';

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
    <article className="group" data-testid="recording-card" data-id={rec.id}>
      <div
        className={cx(
          'relative aspect-video overflow-hidden rounded-[18px]',
          !thumb && 'thumb-placeholder',
          status?.hosted && 'ring-2 ring-ok ring-offset-2 ring-offset-bg',
        )}
      >
        <button
          type="button"
          onClick={onPlay}
          aria-label={`Play ${rec.name}, ${formatDuration(rec.durationMs)}${rec.markers.length ? `, ${rec.markers.length} marker${rec.markers.length === 1 ? '' : 's'}` : ''}`}
          className="absolute inset-0 block h-full w-full"
        >
          {/* A plain <img>: it's a local blob URL, so next/image has nothing to optimize. */}
          {thumb && <img src={thumb} alt="" className="h-full w-full object-cover" />}
          <span
            aria-hidden="true"
            className={cx(
              'absolute left-1/2 top-1/2 grid h-12 w-12 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-bg/90 text-ink transition',
              REVEAL,
            )}
          >
            <PlayIcon width={18} height={18} fill="currentColor" />
          </span>
        </button>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-2.5 right-2.5 rounded-full bg-black/65 px-2 py-0.5 text-xs font-medium tabular-nums text-white backdrop-blur"
        >
          {formatDuration(rec.durationMs)}
        </span>
        {rec.markers.length > 0 && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-2.5 left-2.5 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-xs font-medium text-white backdrop-blur"
          >
            <MarkerIcon width={12} height={12} fill="currentColor" />
            {rec.markers.length}
          </span>
        )}
        {/* Actions show on hover or keyboard focus, and always on touch screens. */}
        <div className={cx('absolute right-2.5 top-2.5 flex gap-1.5 transition', REVEAL)}>
          <button type="button" className={OVERLAY_BTN} onClick={onShare}>
            {link && sharing
              ? 'Link settings'
              : session.status === 'signed-in'
                ? 'Share'
                : 'Share…'}
          </button>
          <button
            type="button"
            className={OVERLAY_BTN}
            onClick={() => downloadBlob(rec.blob, `${safeFilename(rec.name)}.${extFor(rec.mime)}`)}
          >
            Download
          </button>
          <button
            type="button"
            className={OVERLAY_BTN}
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
          </button>
        </div>
      </div>

      <div className="px-1 pt-3">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          maxLength={200}
          aria-label="Recording name"
          className="-mx-1 w-full rounded-md bg-transparent px-1 text-base font-medium"
        />
        <p className="mt-0.5 text-[13px] tabular-nums text-faint">
          {new Date(rec.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' })} ·{' '}
          {formatBytes(rec.size)}
          {link && sharing && (
            <span className="text-ok">
              {' · '}
              {status?.sending
                ? `sending to ${status.sending}`
                : `${link.viewCount} view${link.viewCount === 1 ? '' : 's'}`}
            </span>
          )}
        </p>

        {link && sharing && (
          <div className="mt-3 flex items-center gap-2" data-testid="share-panel">
            <Chip tone={status?.hosted ? 'ok' : 'neutral'}>
              {status?.hosted ? 'Online' : sender.leader ? 'Connecting…' : 'Another tab'}
            </Chip>
            <input
              readOnly
              value={link.url}
              aria-label="Share link"
              data-testid="share-link"
              className="min-w-0 flex-1 rounded-full bg-surface px-3 py-1.5 text-xs text-muted"
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button
              size="sm"
              variant="ink"
              onClick={async () => {
                await navigator.clipboard.writeText(link.url).catch(() => {});
                toast('Link copied');
              }}
            >
              Copy
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="px-2"
              onClick={() =>
                updateLink(link.slug, { keepSharing: false }).catch((e: Error) =>
                  toast(e.message, 'error'),
                )
              }
            >
              Stop sharing
            </Button>
          </div>
        )}
        {error && <p className="mt-3 text-xs text-warn">{error}</p>}
      </div>
    </article>
  );
}

function EmptyLibrary({ onStart }: { onStart?: (() => void) | undefined }) {
  return (
    <section className="mt-24 border-t border-line pt-10">
      <h2 className="text-[28px] font-semibold leading-tight">Your recordings</h2>
      <p className="mt-2 max-w-xl text-[17px] leading-relaxed text-muted">
        Nothing here yet. Recordings are saved in this browser and stay here until you delete them.
      </p>
      {onStart && (
        <Button variant="secondary" className="mt-6" onClick={onStart}>
          Start your first recording
        </Button>
      )}
    </section>
  );
}
