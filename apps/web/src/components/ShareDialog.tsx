'use client';

import { formatBytes, formatDuration, type StoredRecording } from '@cuecast/core';
import type { Link } from '@cuecast/protocol';
import { AlertIcon, Button, Chip, Spinner, Switch } from '@cuecast/ui';
import { useEffect, useState } from 'react';
import { revokeLink, shareRecording, updateLink, useSender } from '@/lib/sender';
import { toast } from '@/lib/toast';
import { Modal } from './Modal';
import { useObjectUrl } from './useObjectUrl';

const EXPIRY_OPTIONS = [
  { label: 'Never', days: 0 },
  { label: 'In 1 day', days: 1 },
  { label: 'In 7 days', days: 7 },
  { label: 'In 30 days', days: 30 },
];

export function ShareDialog({
  recording,
  onClose,
}: {
  recording: StoredRecording;
  onClose: () => void;
}) {
  const [link, setLink] = useState<Link | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sender = useSender();
  const thumb = useObjectUrl(recording.thumb);

  // Opening the dialog is the share action: it creates (or reuses) the link and starts hosting.
  useEffect(() => {
    shareRecording(recording.id)
      .then(setLink)
      .catch((e: Error) => setError(e.message));
  }, [recording.id]);

  // Keep the dialog in step with the manager (presence, edits from the dashboard).
  const live = link ? (sender.links.find((l) => l.slug === link.slug) ?? link) : null;
  const status = live ? sender.statuses[live.slug] : undefined;

  const patch = async (p: Parameters<typeof updateLink>[1]) => {
    if (!live) return;
    try {
      setLink(await updateLink(live.slug, p));
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <Modal onClose={onClose} labelledBy="share-title" className="w-[480px]">
      <div className="flex gap-4 border-b border-line p-6">
        <div className="thumb-placeholder aspect-video w-28 shrink-0 overflow-hidden rounded-lg border border-line">
          {thumb && <img src={thumb} alt="" className="h-full w-full object-cover" />}
        </div>
        <div className="min-w-0">
          <h2 id="share-title" className="truncate text-[15px] font-semibold">
            {recording.name}
          </h2>
          <p className="mt-1 font-mono text-xs text-faint">
            {formatDuration(recording.durationMs)} · {formatBytes(recording.size)}
            {recording.markers.length ? ` · ${recording.markers.length} chapters` : ''}
          </p>
          <div className="mt-2">
            {status?.hosted ? (
              <Chip tone="ok">Online from this tab</Chip>
            ) : !sender.leader && live ? (
              <Chip tone="neutral">Shared from another tab</Chip>
            ) : (
              <Chip tone="neutral">
                {live?.keepSharing === false ? 'Not sharing' : 'Connecting…'}
              </Chip>
            )}
          </div>
        </div>
      </div>

      <div className="space-y-5 p-6">
        {error ? (
          <p role="alert" className="text-sm text-danger">
            Couldn&apos;t create the link: {error}
          </p>
        ) : !live ? (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Spinner /> Creating link…
          </p>
        ) : (
          <>
            <div>
              <label className="text-xs font-medium text-muted" htmlFor="share-link">
                Link
              </label>
              <div className="mt-1.5 flex gap-2">
                <input
                  id="share-link"
                  data-testid="share-link"
                  readOnly
                  value={live.url}
                  onFocus={(e) => e.currentTarget.select()}
                  className="min-w-0 flex-1 rounded-ctl border border-line bg-raised px-3 py-2.5 font-mono text-sm"
                />
                <Button
                  variant="ink"
                  onClick={async () => {
                    await navigator.clipboard.writeText(live.url).catch(() => {});
                    toast('Link copied');
                  }}
                >
                  Copy link
                </Button>
              </div>
            </div>

            <div className="divide-y divide-line rounded-ctl border border-line">
              <Row
                title="Keep sharing"
                hint="Host this link whenever any Cuecast tab is open"
                control={
                  <Switch
                    label="Keep sharing"
                    checked={live.keepSharing}
                    onChange={(v) => patch({ keepSharing: v })}
                  />
                }
              />
              <Row
                title="Allow download"
                hint="Hiding the button deters casual saving. It can't stop screen capture."
                control={
                  <Switch
                    label="Allow download"
                    checked={live.allowDownload}
                    onChange={(v) => patch({ allowDownload: v })}
                  />
                }
              />
              <Row
                title="Expires"
                hint={
                  live.expiresAt
                    ? `Stops working ${new Date(live.expiresAt).toLocaleString()}`
                    : 'The link stops working after this'
                }
                control={
                  <select
                    aria-label="Expires"
                    defaultValue=""
                    onChange={(e) => {
                      const days = Number(e.target.value);
                      void patch({
                        expiresAt: days
                          ? new Date(Date.now() + days * 86_400_000).toISOString()
                          : null,
                      });
                    }}
                    className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm"
                  >
                    <option value="" disabled>
                      {live.expiresAt ? 'Change…' : 'Never'}
                    </option>
                    {EXPIRY_OPTIONS.map((o) => (
                      <option key={o.label} value={o.days}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                }
              />
            </div>

            <p className="flex gap-2.5 rounded-ctl bg-warn-soft px-4 py-3 text-xs leading-relaxed">
              <AlertIcon className="mt-px shrink-0 text-warn" />
              Viewers receive the video directly from this browser, so the link works only while
              Cuecast is open here.
            </p>
          </>
        )}
      </div>

      <div className="flex justify-between border-t border-line px-6 py-4">
        {live ? (
          <Button
            variant="ghost"
            className="text-danger hover:text-danger"
            onClick={async () => {
              if (
                !window.confirm(
                  'Revoke this link? Anyone who has it will no longer be able to watch.',
                )
              )
                return;
              await revokeLink(live.slug).catch((e: Error) => toast(e.message, 'error'));
              onClose();
            }}
          >
            Revoke link
          </Button>
        ) : (
          <span />
        )}
        <Button onClick={onClose}>Done</Button>
      </div>
    </Modal>
  );
}

function Row({ title, hint, control }: { title: string; hint: string; control: React.ReactNode }) {
  return (
    <div className="flex items-center gap-4 px-4 py-3.5">
      <span className="flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="text-xs text-muted">{hint}</span>
      </span>
      {control}
    </div>
  );
}
