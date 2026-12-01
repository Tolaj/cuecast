'use client';

import { downloadBlob, extFor, formatBytes, formatDuration, safeFilename } from '@cuecast/core';
import { Button, MarkerIcon, MoreIcon, PlayIcon, Switch, cx } from '@cuecast/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  deleteExtensionRecording,
  loadExtensionRecording,
  renameExtensionRecording,
  shareExtensionRecording,
} from '@/lib/extension';
import {
  askToDelete,
  cancelGetVideo,
  getVideo,
  isOnOtherDevices,
  renameRecord,
  setOnOtherDevices,
  useTransfers,
} from '@/lib/records';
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
import type { LibraryRow } from './rows';

const report = (p: Promise<unknown>) => p.catch((e: Error) => toast(e.message, 'error'));

/**
 * One line of the library: a recording in this browser or its extension, one on another device, or
 * a link whose video lives in another browser. The "more" button opens its settings underneath.
 */
export function RecordingRow({
  row,
  open,
  onToggle,
  onShare,
}: {
  row: LibraryRow;
  open: boolean;
  onToggle: () => void;
  onShare?: (() => void) | undefined;
}) {
  const { rec, ext, record, link, where } = row;
  const sender = useSender();
  const session = useSession();
  const transfer = useTransfers()[row.id];
  const blobThumb = useObjectUrl(rec?.thumb ?? null);
  const thumb = blobThumb ?? ext?.thumb ?? record?.thumbnail ?? link?.thumbnail ?? null;
  const title = row.name;
  const [name, setName] = useState(title);
  useEffect(() => setName(title), [title]);
  const [busy, setBusy] = useState(false);

  const status = link ? sender.statuses[link.slug] : undefined;
  const error = link ? sender.errors[link.slug] : undefined;
  /** A link that was revoked or has expired: all that is left of it is something to delete. */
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
  const panelId = `row-${row.id}`;
  const playHref = rec ? `/library/${rec.id}` : ext ? `/library/ext/${ext.id}` : null;
  const holderOnline = !!record?.holders.some((h) => h.online);
  const markers = rec?.markers.length ?? ext?.markers.length ?? 0;

  const picture = (
    <>
      {thumb && !ended && <img src={thumb} alt="" className="h-full w-full object-cover" />}
      <span
        aria-hidden="true"
        className="absolute bottom-2.5 right-2.5 rounded-full bg-black/45 px-3 py-1 font-mono text-[13px] text-white backdrop-blur-sm"
      >
        {formatDuration(row.durationMs)}
      </span>
    </>
  );
  const frame = 'relative block aspect-[16/10] overflow-hidden rounded-[22px] thumb-placeholder';

  const saveName = async () => {
    const next = name.trim() || 'Untitled';
    if (next === row.name) return setName(next);
    try {
      if (rec) setName(await rename(rec, link, name));
      else if (ext) {
        await renameExtensionRecording(ext.id, next);
        if (link) await updateLink(link.slug, { title: next }).catch(() => {});
      } else if (record) {
        await renameRecord(record.id, next);
      }
    } catch (e) {
      setName(row.name);
      toast((e as Error).message, 'error');
    }
  };

  /** A recording in the extension: the extension makes the link, since it hosts the video. */
  const shareFromExtension = async () => {
    if (!ext) return;
    setBusy(true);
    try {
      const { url } = await shareExtensionRecording(ext.id);
      await copyLink(url);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const downloadExtension = async () => {
    if (!ext) return;
    setBusy(true);
    try {
      const blob = await loadExtensionRecording(ext);
      downloadBlob(blob, `${safeFilename(ext.name)}.${extFor(ext.mime)}`);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  let primary: React.ReactNode;
  if (ended) {
    primary = (
      <Button variant="danger" className="h-10 flex-1" onClick={() => confirmDeleteLink(link.slug)}>
        Delete
      </Button>
    );
  } else if (where === 'elsewhere' && record) {
    if (transfer?.kind === 'receiving') {
      const pct = Math.min(
        100,
        Math.round((transfer.received / Math.max(1, transfer.total)) * 100),
      );
      primary = (
        <Button className="h-10 flex-1" onClick={() => cancelGetVideo(row.id)}>
          {pct}% · Cancel
        </Button>
      );
    } else if (transfer?.kind === 'asking' || transfer?.kind === 'waiting') {
      primary = (
        <Button className="h-10 flex-1" onClick={() => cancelGetVideo(row.id)}>
          Waiting · Cancel
        </Button>
      );
    } else {
      primary = (
        <Button variant="ink" className="h-10 flex-1" onClick={() => void getVideo(record)}>
          {transfer?.kind === 'failed' ? 'Try again' : 'Get video'}
        </Button>
      );
    }
  } else if (where === 'gone') {
    primary = (
      <Button className="h-10 flex-1" onClick={() => void report(askToDelete(row.id))}>
        Remove
      </Button>
    );
  } else if (link) {
    primary = (
      <Button className="h-10 flex-1" onClick={() => void copyLink(link.url)}>
        Copy link
      </Button>
    );
  } else if (where === 'extension') {
    primary = (
      <Button
        variant="ink"
        className="h-10 flex-1"
        disabled={busy}
        onClick={() => void shareFromExtension()}
      >
        {session.status === 'signed-in' ? 'Share' : 'Share…'}
      </Button>
    );
  } else if (rec) {
    primary = (
      <Button variant="ink" className="h-10 flex-1" onClick={onShare}>
        {session.status === 'signed-in' ? 'Share' : 'Share…'}
      </Button>
    );
  }

  const note =
    where === 'elsewhere' ? (
      <span className={holderOnline ? 'text-ok' : 'text-warn'}>
        {' · '}
        {record?.holders.some((h) => h.kind === 'extension')
          ? 'In the extension on another device'
          : 'On another device'}
        {holderOnline ? ', online' : ', offline'}
      </span>
    ) : where === 'gone' ? (
      <span className="text-warn"> · Video no longer on this device</span>
    ) : where === 'extension' ? (
      <span> · In the Chrome extension</span>
    ) : where === 'link' && !ended ? (
      <span className="text-warn"> · Recorded in another browser</span>
    ) : null;

  const chip =
    where === 'elsewhere' || where === 'gone' ? null : (
      <span
        className={cx(
          'absolute left-2.5 top-2.5 rounded-full px-3 py-1 text-xs font-semibold',
          online
            ? 'bg-ink text-bg'
            : ended
              ? 'bg-danger text-white'
              : 'bg-black/45 text-white backdrop-blur-sm',
        )}
      >
        {state}
      </span>
    );

  return (
    <article
      className="flex flex-col rounded-[28px] bg-surface p-3"
      data-testid={where === 'link' ? 'link-row' : 'recording-card'}
      data-id={where === 'link' ? undefined : row.id}
      data-slug={link?.slug}
      data-where={where}
    >
      <div className={frame}>
        {playHref ? (
          <Link
            href={playHref}
            aria-label={`Play ${row.name}, ${formatDuration(row.durationMs)}${markers ? `, ${markers} marker${markers === 1 ? '' : 's'}` : ''}`}
            className="group absolute inset-0"
          >
            {picture}
            <span
              aria-hidden="true"
              className="absolute inset-0 grid place-items-center bg-black/25 text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100"
            >
              <PlayIcon width={28} height={28} fill="currentColor" />
            </span>
          </Link>
        ) : (
          picture
        )}
        {chip}
      </div>

      <div className="min-w-0 px-2 pt-3">
        {where === 'link' || where === 'gone' ? (
          <p className={cx('truncate text-lg font-semibold', ended && 'text-faint line-through')}>
            {title}
          </p>
        ) : (
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => void saveName()}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            maxLength={200}
            aria-label="Recording name"
            className="-mx-1 w-full rounded-md bg-transparent px-1 text-lg font-semibold tracking-[-0.02em] text-ellipsis"
          />
        )}
        <p className="mt-0.5 flex items-baseline justify-between gap-3 text-[13px] text-faint">
          <span className="min-w-0">
            {shortDate(row.createdAt)} · {formatBytes(row.size)}
            {markers > 0 && (
              <>
                {' · '}
                <MarkerIcon width={11} height={11} className="inline align-[-1px]" /> {markers}
              </>
            )}
            {note}
          </span>
          {link && (
            <span className="shrink-0 tabular-nums">
              {link.viewCount} view{link.viewCount === 1 ? '' : 's'}
            </span>
          )}
        </p>
        {transfer?.kind === 'failed' && <p className="text-[13px] text-warn">{transfer.message}</p>}
        {transfer?.kind === 'waiting' && !transfer.online && (
          <p className="text-[13px] text-warn">
            That device is offline. It will start when it comes back.
          </p>
        )}
      </div>

      <div className="mt-3 flex items-center gap-2 px-1 pb-1">
        {primary}
        {!ended && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            aria-label={`More for ${title}`}
            onClick={onToggle}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-raised hover:bg-line"
          >
            <MoreIcon width={20} height={20} />
          </button>
        )}
      </div>

      {error && <p className="px-2 pb-2 text-[13px] text-warn">{error}</p>}

      {open && !ended && (
        <div
          id={panelId}
          className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[22px] bg-raised p-4 text-sm"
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
              <LinkSwitches
                link={link}
                local={!!rec || !!ext}
                className="flex items-center gap-2.5"
              />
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
          {rec && session.status === 'signed-in' && (
            <span
              className="flex items-center gap-2.5 text-muted"
              title="Only the name, date, length and a small picture go to your account. The video stays here."
            >
              <span className="font-medium">Show on my other devices</span>
              <Switch
                label={`Show ${rec.name} on my other devices`}
                checked={isOnOtherDevices(record)}
                onChange={(v) => void report(setOnOtherDevices(rec, v))}
              />
            </span>
          )}
          <div className="ml-auto flex flex-wrap gap-2">
            {playHref && (
              <Link
                href={playHref}
                className="inline-flex h-8 items-center rounded-full border border-line bg-surface px-3.5 text-[13px] font-semibold hover:bg-raised"
              >
                Open
              </Link>
            )}
            {rec && (
              <Button size="sm" className="bg-surface" onClick={() => download(rec)}>
                Download
              </Button>
            )}
            {ext && (
              <Button
                size="sm"
                className="bg-surface"
                disabled={busy}
                onClick={() => void downloadExtension()}
              >
                Download
              </Button>
            )}
            {link && !rec && !ext && (
              <Button
                size="sm"
                className="bg-surface"
                onClick={() => {
                  const next = window.prompt('Rename link', link.title)?.trim();
                  if (next) void report(updateLink(link.slug, { title: next }));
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
            ) : ext ? (
              <Button
                size="sm"
                variant="danger"
                disabled={busy}
                onClick={() => {
                  const message = link
                    ? 'Delete this recording from the Chrome extension? Its link stops working. This cannot be undone.'
                    : 'Delete this recording from the Chrome extension? This cannot be undone.';
                  if (window.confirm(message)) void report(deleteExtensionRecording(ext.id));
                }}
              >
                Delete
              </Button>
            ) : where === 'elsewhere' ? (
              <Button
                size="sm"
                variant="danger"
                onClick={() => {
                  if (
                    window.confirm(
                      'Delete this recording from the device that has it? It will be removed next time that device is online. This cannot be undone.',
                    )
                  )
                    void report(askToDelete(row.id));
                }}
              >
                Delete
              </Button>
            ) : link ? (
              <Button size="sm" variant="danger" onClick={() => confirmDeleteLink(link.slug)}>
                Delete link
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </article>
  );
}
