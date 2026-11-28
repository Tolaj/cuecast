'use client';

import { downloadBlob, extFor, safeFilename, type StoredRecording } from '@cuecast/core';
import type { Link } from '@cuecast/protocol';
import { Switch } from '@cuecast/ui';
import { deleteRecording, updateRecording } from '@/lib/library';
import { deleteLink, onLibraryChanged, revokeLink, updateLink } from '@/lib/sender';
import { toast } from '@/lib/toast';

const report = (p: Promise<unknown>) => p.catch((e: Error) => toast(e.message, 'error'));

export async function copyLink(url: string): Promise<void> {
  await navigator.clipboard.writeText(url).catch(() => {});
  toast('Link copied');
}

export function download(rec: StoredRecording): void {
  downloadBlob(rec.blob, `${safeFilename(rec.name)}.${extFor(rec.mime)}`);
}

export function confirmRevoke(slug: string): void {
  if (window.confirm('Revoke this link? Anyone who has it will no longer be able to watch.')) {
    void report(revokeLink(slug));
  }
}

export function confirmDeleteLink(slug: string): void {
  if (window.confirm('Delete this link and its view history? This cannot be undone.')) {
    void report(deleteLink(slug));
  }
}

/** Resolves to true once the recording is gone. */
export async function confirmDeleteRecording(
  rec: StoredRecording,
  link: Link | undefined,
): Promise<boolean> {
  const message = link
    ? 'Delete this recording from this browser? Its link will stop working until you share it again from a browser that has the file. This cannot be undone.'
    : 'Delete this recording from this browser? This cannot be undone.';
  if (!window.confirm(message)) return false;
  await deleteRecording(rec.id);
  await onLibraryChanged();
  return true;
}

/** Saves a new name, keeping the link title in step so viewers see it. */
export async function rename(
  rec: StoredRecording,
  link: Link | undefined,
  next: string,
): Promise<string> {
  const name = next.trim() || 'Untitled';
  if (name === rec.name) return name;
  await updateRecording(rec.id, { name });
  if (link) await updateLink(link.slug, { title: name }).catch(() => {});
  return name;
}

const DAY = 86_400_000;

export const shortDate = (value: number | string) =>
  new Date(value).toLocaleDateString([], { month: 'short', day: 'numeric' });

export function lastViewed(iso: string | null): string {
  if (!iso) return 'Never';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins >= 0 && mins < 1) return 'Just now';
  if (mins >= 0 && mins < 60) return `${mins} min ago`;
  return shortDate(iso);
}

export function ExpirySelect({ link }: { link: Link }) {
  return (
    <select
      aria-label={`Expiry of ${link.title}`}
      value=""
      onChange={(e) => {
        const days = Number(e.target.value);
        void report(
          updateLink(link.slug, {
            expiresAt: days ? new Date(Date.now() + days * DAY).toISOString() : null,
          }),
        );
      }}
      className="h-9 rounded-full border border-line bg-surface px-3 text-sm text-ink"
    >
      <option value="" disabled>
        {link.expiresAt ? shortDate(link.expiresAt) : 'Never'}
      </option>
      <option value="0">Never</option>
      <option value="1">In 1 day</option>
      <option value="7">In 7 days</option>
      <option value="30">In 30 days</option>
    </select>
  );
}

/** "Allow download" and "Keep sharing". `local` says whether this browser has the video. */
export function LinkSwitches({
  link,
  local,
  className,
}: {
  link: Link;
  local: boolean;
  className?: string;
}) {
  const rows = [
    {
      label: 'Keep sharing',
      checked: link.keepSharing,
      disabled: !local && !link.keepSharing,
      hint: local ? undefined : 'Open Cuecast where you recorded it to share this link',
      set: (v: boolean) => updateLink(link.slug, { keepSharing: v }),
    },
    {
      label: 'Allow download',
      checked: link.allowDownload,
      disabled: false,
      hint: undefined,
      set: (v: boolean) => updateLink(link.slug, { allowDownload: v }),
    },
  ];
  return (
    <>
      {rows.map((r) => (
        <span key={r.label} title={r.hint} className={className}>
          <span className="font-medium">{r.label}</span>
          <Switch
            label={`${r.label}: ${link.title}`}
            checked={r.checked}
            disabled={r.disabled}
            onChange={(v) => void report(r.set(v))}
          />
        </span>
      ))}
    </>
  );
}
