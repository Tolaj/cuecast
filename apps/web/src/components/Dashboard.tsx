'use client';

import type { Link as ShareLink } from '@cuecast/protocol';
import { Button, Card, Chip, Spinner, Switch, cx } from '@cuecast/ui';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { getDeviceId } from '@/lib/device';
import { useLibrary } from '@/lib/library';
import { deleteLink, revokeLink, updateLink, useSender } from '@/lib/sender';
import { useSession } from '@/lib/session';
import { toast } from '@/lib/toast';
import { AppShell } from './AppShell';
import { SignInDialog } from './SignInDialog';

export function Dashboard() {
  return (
    <AppShell>
      <main
        id="main"
        tabIndex={-1}
        className="outline-none mx-auto max-w-[1120px] px-6 pb-28 pt-10"
      >
        <DashboardBody />
      </main>
    </AppShell>
  );
}

function DashboardBody() {
  const session = useSession();
  const sender = useSender();
  const [signingIn, setSigningIn] = useState(false);

  if (session.status === 'loading' || (session.status === 'signed-in' && !sender.loaded)) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted" aria-busy="true">
        <Spinner /> Loading your links…
      </div>
    );
  }

  if (session.status === 'signed-out') {
    return (
      <Card className="mx-auto max-w-lg p-8 text-center">
        <h1 className="text-xl font-semibold tracking-tight">Sign in to see your links</h1>
        <p className="mt-2 text-sm text-muted">
          The dashboard lists the links you&apos;ve shared, who&apos;s online and how often they
          were watched. Recording works without an account.
        </p>
        <Button variant="ink" className="mt-6" onClick={() => setSigningIn(true)}>
          Sign in
        </Button>
        {signingIn && <SignInDialog onClose={() => setSigningIn(false)} />}
      </Card>
    );
  }

  if (sender.linksError && !sender.links.length) {
    return (
      <Card className="mx-auto max-w-lg p-8 text-center">
        <h1 className="text-xl font-semibold tracking-tight">Can&apos;t reach Cuecast right now</h1>
        <p className="mt-2 text-sm text-muted" role="status">
          Your links are fine and your recordings are safe in this browser. We&apos;ll keep trying
          every few seconds.
        </p>
      </Card>
    );
  }

  const active = sender.links.filter((l) => l.status === 'active');
  const online = active.filter((l) => l.online).length;
  const views = sender.links.reduce((n, l) => n + l.viewCount, 0);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Share links</h1>
          <p className="mt-1 text-sm text-muted">
            Links send video straight from the browser that has it. Online means a viewer could
            watch right now.
          </p>
        </div>
        <dl className="flex gap-6 text-right">
          <Stat value={active.length} label="active links" />
          <Stat value={online} label="online now" tone="ok" />
          <Stat value={views} label="views" />
        </dl>
      </div>

      {sender.linksError && (
        <p role="status" className="mt-6 rounded-ctl bg-warn-soft px-4 py-2.5 text-sm">
          Can&apos;t reach Cuecast right now, so this list may be out of date. Retrying…
        </p>
      )}

      {sender.links.length === 0 ? (
        <div className="mt-10 rounded-card border border-dashed border-line p-10 text-center">
          <p className="text-sm font-medium">No links yet</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted">
            Share a recording from your library and it will show up here with its views.
          </p>
          <Link
            href="/"
            className="mt-4 inline-flex rounded-ctl bg-ink px-4 py-2 text-sm font-medium text-bg"
          >
            Go to your recordings
          </Link>
        </div>
      ) : (
        <div className="mt-8 overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full whitespace-nowrap text-sm" data-testid="links-table">
            <thead className="border-b border-line text-left text-xs text-muted">
              <tr>
                <th className="px-5 py-3 font-medium">Recording</th>
                <th className="px-3 py-3 font-medium">Status</th>
                <th className="px-3 py-3 text-right font-medium">Views</th>
                <th className="px-3 py-3 font-medium">Last viewed</th>
                <th className="px-3 py-3 font-medium">Expires</th>
                <th className="px-3 py-3 font-medium">Download</th>
                <th className="px-3 py-3 font-medium">Keep sharing</th>
                <th className="px-5 py-3">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {sender.links.map((l) => (
                <LinkRow key={l.slug} link={l} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Stat({ value, label, tone }: { value: number; label: string; tone?: 'ok' }) {
  return (
    <div>
      <dd className={cx('font-mono text-2xl font-medium', tone === 'ok' && 'text-ok')}>{value}</dd>
      <dt className="text-xs text-muted">{label}</dt>
    </div>
  );
}

function when(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60_000);
  if (mins >= 0 && mins < 1) return 'Just now';
  if (mins >= 0 && mins < 60) return `${mins} min ago`;
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function LinkRow({ link }: { link: ShareLink }) {
  const { recordings } = useLibrary();
  const sender = useSender();
  const [menu, setMenu] = useState(false);
  const local =
    link.senderDeviceId === getDeviceId() && recordings.some((r) => r.id === link.localRecordingId);
  const ended = link.status !== 'active';
  const hostedHere = !!sender.statuses[link.slug]?.hosted;

  const act = (p: Promise<unknown>) => p.catch((e: Error) => toast(e.message, 'error'));

  return (
    <tr
      className={cx(ended && 'text-faint', !ended && !local && 'bg-warn-soft/40')}
      data-slug={link.slug}
    >
      <td className="px-5 py-4">
        <div className="flex items-center gap-3">
          <div
            className={cx(
              'aspect-video w-20 shrink-0 overflow-hidden rounded-md border border-line',
              ended ? 'border-dashed' : !link.thumbnail && 'thumb-placeholder',
            )}
          >
            {!ended && link.thumbnail && (
              <img src={link.thumbnail} alt="" className="h-full w-full object-cover" />
            )}
          </div>
          <div className="min-w-0 max-w-[280px]">
            <p className={cx('truncate font-medium', ended && 'line-through')}>{link.title}</p>
            {!ended && !local ? (
              <p className="mt-0.5 text-xs text-warn">Not in this browser</p>
            ) : (
              <p className="mt-0.5 font-mono text-xs text-faint">/v/{link.slug}</p>
            )}
          </div>
        </div>
      </td>
      <td className="px-3">
        {link.status === 'revoked' ? (
          <span className="rounded-full border border-line px-2 py-0.5 text-xs font-medium">
            Revoked
          </span>
        ) : link.status === 'expired' ? (
          <span className="rounded-full border border-line px-2 py-0.5 text-xs font-medium">
            Expired
          </span>
        ) : link.online || hostedHere ? (
          <Chip tone="ok">Online</Chip>
        ) : (
          <Chip tone="neutral">Offline</Chip>
        )}
      </td>
      <td className="px-3 text-right font-mono">{link.viewCount}</td>
      <td className={cx('px-3', !ended && 'text-muted')}>{when(link.lastViewedAt)}</td>
      <td className={cx('px-3', !ended && 'text-muted')}>
        {ended
          ? '—'
          : link.expiresAt
            ? new Date(link.expiresAt).toLocaleDateString([], { month: 'short', day: 'numeric' })
            : 'Never'}
      </td>
      <td className="px-3">
        {ended ? (
          '—'
        ) : (
          <Switch
            label="Allow download"
            checked={link.allowDownload}
            onChange={(v) => act(updateLink(link.slug, { allowDownload: v }))}
          />
        )}
      </td>
      <td className="px-3">
        {ended ? (
          '—'
        ) : (
          <span title={local ? undefined : 'Open Cuecast where you recorded it to host this link'}>
            <Switch
              label="Keep sharing"
              checked={link.keepSharing}
              disabled={!local && !link.keepSharing}
              onChange={(v) => act(updateLink(link.slug, { keepSharing: v }))}
            />
          </span>
        )}
      </td>
      <td className="relative px-5 text-right">
        {ended ? (
          <Button
            variant="ghost"
            size="sm"
            className="text-danger hover:text-danger"
            onClick={() => {
              if (window.confirm('Delete this link and its view history? This cannot be undone.')) {
                void act(deleteLink(link.slug));
              }
            }}
          >
            Delete
          </Button>
        ) : (
          <div className="inline-flex gap-1">
            <Button
              size="sm"
              onClick={async () => {
                await navigator.clipboard.writeText(link.url).catch(() => {});
                toast('Link copied');
              }}
            >
              Copy link
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`More actions for ${link.title}`}
              aria-haspopup="menu"
              aria-expanded={menu}
              onClick={() => setMenu((m) => !m)}
            >
              <span aria-hidden="true">···</span>
            </Button>
          </div>
        )}
        {menu && <RowMenu link={link} onClose={() => setMenu(false)} act={act} />}
      </td>
    </tr>
  );
}

function RowMenu({
  link,
  onClose,
  act,
}: {
  link: ShareLink;
  onClose: () => void;
  act: (p: Promise<unknown>) => Promise<unknown>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const onDoc = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const item = 'block w-full rounded-lg px-3 py-2 text-left hover:bg-raised focus:bg-raised';
  return (
    <div
      ref={ref}
      role="menu"
      className="absolute right-5 top-full z-10 -mt-2 w-48 rounded-ctl border border-line bg-surface p-1 text-left text-sm shadow-xl shadow-black/10"
    >
      <button
        role="menuitem"
        className={item}
        onClick={() => {
          const title = window.prompt('Rename link', link.title)?.trim();
          if (title) void act(updateLink(link.slug, { title }));
          onClose();
        }}
      >
        Rename
      </button>
      {[1, 7, 30].map((days) => (
        <button
          key={days}
          role="menuitem"
          className={item}
          onClick={() => {
            void act(
              updateLink(link.slug, {
                expiresAt: new Date(Date.now() + days * 86_400_000).toISOString(),
              }),
            );
            onClose();
          }}
        >
          Expire in {days} {days === 1 ? 'day' : 'days'}
        </button>
      ))}
      {link.expiresAt && (
        <button
          role="menuitem"
          className={item}
          onClick={() => {
            void act(updateLink(link.slug, { expiresAt: null }));
            onClose();
          }}
        >
          Never expire
        </button>
      )}
      <button
        role="menuitem"
        className={item}
        onClick={() => {
          if (
            window.confirm('Revoke this link? Anyone who has it will no longer be able to watch.')
          ) {
            void act(revokeLink(link.slug));
          }
          onClose();
        }}
      >
        Revoke link
      </button>
      <div className="my-1 border-t border-line" />
      <button
        role="menuitem"
        className={cx(item, 'text-danger')}
        onClick={() => {
          if (window.confirm('Delete this link and its view history? This cannot be undone.')) {
            void act(deleteLink(link.slug));
          }
          onClose();
        }}
      >
        Delete link
      </button>
    </div>
  );
}
