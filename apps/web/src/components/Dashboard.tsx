'use client';

import type { Link as ShareLink } from '@cuecast/protocol';
import { Button, Chip, MoreIcon, Skeleton, Switch, cx } from '@cuecast/ui';
import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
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
        className="outline-none mx-auto max-w-[1180px] px-6 pb-28 pt-14 sm:pt-20"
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
    return <DashboardSkeleton />;
  }

  if (session.status === 'signed-out') {
    return (
      <div className="max-w-xl">
        <h1 className="text-[40px] font-semibold leading-[1.05] sm:text-[52px]">
          Sign in to see your links
        </h1>
        <p className="mt-5 text-[17px] leading-relaxed text-muted">
          This is where you see who watched, turn a link off, or make it expire. Recording works
          without an account.
        </p>
        <Button variant="ink" size="lg" className="mt-8" onClick={() => setSigningIn(true)}>
          Sign in
        </Button>
        {signingIn && <SignInDialog onClose={() => setSigningIn(false)} />}
      </div>
    );
  }

  if (sender.linksError && !sender.links.length) {
    return (
      <div className="max-w-xl">
        <h1 className="text-[40px] font-semibold leading-[1.05]">
          Can&apos;t reach Cuecast right now
        </h1>
        <p className="mt-5 text-[17px] leading-relaxed text-muted" role="status">
          Your links are fine and your recordings are safe in this browser. We&apos;ll keep trying
          every few seconds.
        </p>
      </div>
    );
  }

  const active = sender.links.filter((l) => l.status === 'active');
  const online = active.filter((l) => l.online || sender.statuses[l.slug]?.hosted).length;
  const views = sender.links.reduce((n, l) => n + l.viewCount, 0);
  const sendingLinks = active.filter((l) => (sender.statuses[l.slug]?.sending ?? 0) > 0);
  const watching = sendingLinks.reduce((n, l) => n + (sender.statuses[l.slug]?.sending ?? 0), 0);

  return (
    <>
      <h1 className="text-[40px] font-semibold leading-[1.05] sm:text-[52px]">Your links</h1>

      <section
        aria-label="Right now"
        aria-live="polite"
        className="mt-10 flex flex-wrap items-center justify-between gap-6 rounded-[24px] bg-ink px-7 py-6 text-bg"
        data-testid="live-strip"
      >
        <div>
          <p className="font-display text-[26px] font-semibold leading-tight">
            {watching
              ? `${watching} ${watching === 1 ? 'person' : 'people'} watching`
              : 'Nobody watching right now'}
          </p>
          <p className="mt-1 text-sm opacity-70">
            {watching
              ? `${sendingLinks.map((l) => l.title).join(', ')} · sending from this browser`
              : online
                ? `${online} ${online === 1 ? 'link is' : 'links are'} online and ready to play`
                : 'Open Cuecast in the browser you recorded with to bring links online'}
          </p>
        </div>
        <p className="flex items-baseline gap-2">
          <span className="font-display text-[40px] font-semibold leading-none tabular-nums">
            {views}
          </span>
          <span className="text-sm opacity-70">{views === 1 ? 'view' : 'views'} in total</span>
        </p>
      </section>

      {sender.linksError && (
        <p role="status" className="mt-6 rounded-2xl bg-warn-soft px-4 py-3 text-sm text-warn">
          Can&apos;t reach Cuecast right now, so this list may be out of date. Retrying…
        </p>
      )}

      {sender.links.length === 0 ? (
        <div className="mt-14 border-t border-line pt-10">
          <p className="font-display text-2xl font-semibold">No links yet</p>
          <p className="mt-2 max-w-md text-[15px] text-muted">
            Share a recording and it shows up here with its views.
          </p>
          <Link
            href="/"
            className="mt-6 inline-flex h-10 items-center rounded-full bg-ink px-5 text-sm font-medium text-bg hover:opacity-85"
          >
            Go to your recordings
          </Link>
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-[24px] bg-surface">
          <table className="w-full whitespace-nowrap text-sm" data-testid="links-table">
            <thead className="text-left text-[13px] text-muted">
              <tr>
                <th className="px-6 pb-3 pt-5 font-medium">Recording</th>
                <th className="px-3 pb-3 pt-5 font-medium">Status</th>
                <th className="px-3 pb-3 pt-5 text-right font-medium">Views</th>
                <th className="px-3 pb-3 pt-5 font-medium">Last viewed</th>
                <th className="px-3 pb-3 pt-5 font-medium">Expires</th>
                <th className="px-3 pb-3 pt-5 font-medium">Download</th>
                <th className="px-3 pb-3 pt-5 font-medium">Keep sharing</th>
                <th className="px-6 pb-3 pt-5">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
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

function when(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60_000);
  if (mins >= 0 && mins < 1) return 'Just now';
  if (mins >= 0 && mins < 60) return `${mins} min ago`;
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function DashboardSkeleton() {
  return (
    <div aria-busy="true">
      <span className="sr-only" role="status">
        Loading your links…
      </span>
      <Skeleton className="h-12 w-64" />
      <Skeleton className="mt-10 h-[104px] w-full !rounded-[24px]" />
      <div className="mt-4 divide-y divide-line/70 rounded-[24px] bg-surface px-6">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-3 py-4">
            <Skeleton className="aspect-video w-24 !rounded-xl" />
            <div className="flex-1">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="mt-2 h-3 w-32" />
            </div>
            <Skeleton className="h-8 w-24" />
            <Skeleton className="h-8 w-8" />
          </div>
        ))}
      </div>
    </div>
  );
}

function LinkRow({ link }: { link: ShareLink }) {
  const { recordings } = useLibrary();
  const sender = useSender();
  const [menu, setMenu] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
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
      <td className="px-6 py-4">
        <div className="flex items-center gap-3">
          <div
            className={cx(
              'aspect-video w-24 shrink-0 overflow-hidden rounded-xl bg-raised',
              !ended && !link.thumbnail && 'thumb-placeholder',
            )}
          >
            {!ended && link.thumbnail && (
              <img src={link.thumbnail} alt="" className="h-full w-full object-cover" />
            )}
          </div>
          <div className="min-w-0 max-w-[280px]">
            <p className={cx('truncate font-medium', ended && 'line-through')}>{link.title}</p>
            {!ended && !local ? (
              <p className="mt-0.5 text-[13px] text-warn">Recorded in another browser</p>
            ) : (
              <p className="mt-0.5 text-[13px] text-faint">
                {link.lastViewedAt
                  ? `Last watched ${when(link.lastViewedAt).toLowerCase()}`
                  : 'Not watched yet'}
                {!ended &&
                  (link.expiresAt
                    ? ` · expires ${new Date(link.expiresAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}`
                    : '')}
              </p>
            )}
          </div>
        </div>
      </td>
      <td className="px-3">
        {link.status === 'revoked' ? (
          <span className="text-[13px] font-medium text-faint">Revoked</span>
        ) : link.status === 'expired' ? (
          <span className="text-[13px] font-medium text-faint">Expired</span>
        ) : link.online || hostedHere ? (
          <Chip tone="ok">Online</Chip>
        ) : (
          <Chip tone="neutral">Offline</Chip>
        )}
      </td>
      <td className="px-3 text-right tabular-nums">{link.viewCount}</td>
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
          <span className="text-faint">—</span>
        ) : (
          <Switch
            label={`Allow download of ${link.title}`}
            checked={link.allowDownload}
            onChange={(v) => act(updateLink(link.slug, { allowDownload: v }))}
          />
        )}
      </td>
      <td className="px-3">
        {ended ? (
          <span className="text-faint">—</span>
        ) : (
          <span title={local ? undefined : 'Open Cuecast where you recorded it to share this link'}>
            <Switch
              label={`Keep sharing ${link.title}`}
              checked={link.keepSharing}
              disabled={!local && !link.keepSharing}
              onChange={(v) => act(updateLink(link.slug, { keepSharing: v }))}
            />
          </span>
        )}
      </td>
      <td className="relative px-6 text-right">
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
            <button
              type="button"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-raised text-ink transition hover:bg-line"
              aria-label={`More actions for ${link.title}`}
              aria-haspopup="menu"
              aria-expanded={menu}
              ref={moreRef}
              onClick={() => setMenu((m) => !m)}
            >
              <MoreIcon width={20} height={20} />
            </button>
          </div>
        )}
        {menu && <RowMenu link={link} anchor={moreRef} onClose={() => setMenu(false)} act={act} />}
      </td>
    </tr>
  );
}

function RowMenu({
  link,
  anchor,
  onClose,
  act,
}: {
  link: ShareLink;
  anchor: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  act: (p: Promise<unknown>) => Promise<unknown>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);

  // Positioned against the viewport, so the table's scroll container can't clip it.
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const height = ref.current?.offsetHeight ?? 0;
      const below = r.bottom + 6;
      const top = below + height > window.innerHeight - 8 ? Math.max(8, r.top - 6 - height) : below;
      setPos({ top, right: window.innerWidth - r.right });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor]);

  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        anchor.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose, anchor]);

  // Hover and keyboard focus share one highlight, so two items never light up at once.
  const item =
    'block w-full rounded-xl px-3 py-2 text-left hover:bg-raised focus:outline-none focus-visible:bg-raised';
  return createPortal(
    <div
      ref={ref}
      role="menu"
      style={pos ? { top: pos.top, right: pos.right } : { visibility: 'hidden' }}
      className="fixed z-40 w-52 rounded-2xl bg-surface p-1.5 text-left text-sm shadow-[0_16px_40px_-12px_rgb(40_20_10/0.3)] ring-1 ring-line"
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
    </div>,
    document.body,
  );
}
