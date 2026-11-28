'use client';

import { formatBytes, formatDuration, type StoredRecording } from '@cuecast/core';
import type { Link as ShareLink } from '@cuecast/protocol';
import { Button, MarkerIcon, MoreIcon, PlayIcon, cx } from '@cuecast/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { updateLink, useSender } from '@/lib/sender';
import { useSession } from '@/lib/session';
import { toast } from '@/lib/toast';
import { useObjectUrl } from '../useObjectUrl';
import {
  ExpirySelect,
  LinkSwitches,
  confirmDeleteLink,
  confirmDeleteRecording,
  confirmRevoke,
  copyLink,
  download,
  lastViewed,
  rename,
  shortDate,
} from './actions';

/**
 * One line of the library: a recording in this browser, a link whose video lives in another browser,
 * or both. The "more" button opens its sharing settings underneath.
 */
export function RecordingRow({
  rec,
  link,
  open,
  onToggle,
  onShare,
}: {
  rec?: StoredRecording | undefined;
  link?: ShareLink | undefined;
  open: boolean;
  onToggle: () => void;
  onShare?: (() => void) | undefined;
}) {
  const sender = useSender();
  const session = useSession();
  const blobThumb = useObjectUrl(rec?.thumb ?? null);
  const thumb = blobThumb ?? link?.thumbnail ?? null;
  const title = rec?.name ?? link?.title ?? 'Untitled';
  const [name, setName] = useState(title);
  useEffect(() => setName(title), [title]);

  const status = link ? sender.statuses[link.slug] : undefined;
  const error = link ? sender.errors[link.slug] : undefined;
  const ended = !!link && link.status !== 'active';
  const online = !!link && !ended && (link.online || !!status?.hosted);
  const state = !link
    ? 'Private'
    : link.status === 'revoked'
      ? 'Revoked'
      : link.status === 'expired'
        ? 'Expired'
        : online
          ? 'Online'
          : 'Offline';
  const panelId = `row-${rec?.id ?? link?.slug}`;
  const durationMs = rec?.durationMs ?? link?.durationMs ?? 0;

  const picture = (
    <>
      {thumb && !ended && <img src={thumb} alt="" className="h-full w-full object-cover" />}
      <span
        aria-hidden="true"
        className="absolute bottom-1.5 right-2 font-mono text-[11px] text-white drop-shadow"
      >
        {formatDuration(durationMs)}
      </span>
    </>
  );
  const frame =
    'relative block h-[63px] w-28 shrink-0 overflow-hidden rounded-xl thumb-placeholder';

  return (
    <article
      className={cx('rounded-[20px] border', open ? 'border-ink' : 'border-line')}
      data-testid={rec ? 'recording-card' : 'link-row'}
      data-id={rec?.id}
      data-slug={link?.slug}
    >
      <div className="flex flex-wrap items-center gap-4 p-3.5">
        {rec ? (
          <Link
            href={`/library/${rec.id}`}
            aria-label={`Play ${rec.name}, ${formatDuration(rec.durationMs)}${rec.markers.length ? `, ${rec.markers.length} marker${rec.markers.length === 1 ? '' : 's'}` : ''}`}
            className={cx(frame, 'group')}
          >
            {picture}
            <span
              aria-hidden="true"
              className="absolute inset-0 grid place-items-center bg-black/30 text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100"
            >
              <PlayIcon width={20} height={20} fill="currentColor" />
            </span>
          </Link>
        ) : (
          <span className={frame}>{picture}</span>
        )}

        <div className="min-w-0 flex-[1_1_180px] sm:flex-[1_1_240px]">
          {rec ? (
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={async () => setName(await rename(rec, ended ? undefined : link, name))}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              maxLength={200}
              aria-label="Recording name"
              className="-mx-1 w-full rounded-md bg-transparent px-1 text-base font-semibold text-ellipsis"
            />
          ) : (
            <p
              className={cx('truncate text-base font-semibold', ended && 'text-faint line-through')}
            >
              {title}
            </p>
          )}
          <p className="text-[13px] text-faint">
            {shortDate(rec?.createdAt ?? link!.createdAt)} ·{' '}
            {formatBytes(rec?.size ?? link!.sizeBytes)}
            {rec && rec.markers.length > 0 && (
              <>
                {' · '}
                <MarkerIcon width={11} height={11} className="inline align-[-1px]" />{' '}
                {rec.markers.length}
              </>
            )}
            {!rec && !ended && <span className="text-warn"> · Recorded in another browser</span>}
          </p>
        </div>

        <div className="flex w-full items-center gap-4 sm:w-auto">
          <span className={cx('w-16 text-[13px] font-semibold', online ? 'text-ok' : 'text-faint')}>
            {state}
          </span>
          <span className="mr-auto w-20 text-[13px] tabular-nums text-faint sm:mr-0">
            {link ? `${link.viewCount} view${link.viewCount === 1 ? '' : 's'}` : ''}
          </span>

          {ended ? (
            <Button size="sm" variant="danger" onClick={() => confirmDeleteLink(link.slug)}>
              Delete
            </Button>
          ) : link ? (
            <Button size="sm" className="min-w-24" onClick={() => void copyLink(link.url)}>
              Copy link
            </Button>
          ) : (
            <Button size="sm" variant="ink" className="min-w-24" onClick={onShare}>
              {session.status === 'signed-in' ? 'Share' : 'Share…'}
            </Button>
          )}
          {!ended && (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={panelId}
              aria-label={`More for ${title}`}
              onClick={onToggle}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-line hover:bg-raised"
            >
              <MoreIcon width={20} height={20} />
            </button>
          )}
        </div>
      </div>

      {error && <p className="px-5 pb-3 text-[13px] text-warn">{error}</p>}

      {open && !ended && (
        <div
          id={panelId}
          className="flex flex-wrap items-center gap-x-7 gap-y-3 rounded-b-[19px] border-t border-line bg-raised/50 px-5 py-4 text-sm"
        >
          {link && (
            <>
              <span className="text-muted">
                Last viewed{' '}
                <b className="font-semibold text-ink">{lastViewed(link.lastViewedAt)}</b>
              </span>
              <span className="flex items-center gap-2 text-muted">
                Expires <ExpirySelect link={link} />
              </span>
              <LinkSwitches link={link} local={!!rec} className="flex items-center gap-2.5" />
              <input
                readOnly
                value={link.url}
                aria-label="Share link"
                data-testid="share-link"
                onFocus={(e) => e.currentTarget.select()}
                className="h-9 min-w-0 flex-[1_1_260px] rounded-full border border-line bg-surface px-4 font-mono text-xs text-muted"
              />
            </>
          )}
          <div className="ml-auto flex flex-wrap gap-2">
            {rec && (
              <>
                <Link
                  href={`/library/${rec.id}`}
                  className="inline-flex h-8 items-center rounded-full border border-line bg-surface px-3.5 text-[13px] font-semibold hover:bg-raised"
                >
                  Open
                </Link>
                <Button size="sm" className="bg-surface" onClick={() => download(rec)}>
                  Download
                </Button>
              </>
            )}
            {link && !rec && (
              <Button
                size="sm"
                className="bg-surface"
                onClick={() => {
                  const next = window.prompt('Rename link', link.title)?.trim();
                  if (next) {
                    void updateLink(link.slug, { title: next }).catch((e: Error) =>
                      toast(e.message, 'error'),
                    );
                  }
                }}
              >
                Rename
              </Button>
            )}
            {link && (
              <Button size="sm" variant="danger" onClick={() => confirmRevoke(link.slug)}>
                Revoke link
              </Button>
            )}
            {rec ? (
              <Button
                size="sm"
                variant="danger"
                onClick={() => void confirmDeleteRecording(rec, link)}
              >
                Delete
              </Button>
            ) : (
              <Button size="sm" variant="danger" onClick={() => confirmDeleteLink(link!.slug)}>
                Delete link
              </Button>
            )}
          </div>
        </div>
      )}
    </article>
  );
}
