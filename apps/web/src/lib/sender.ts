'use client';

import {
  ShareHost,
  httpSenderSignaling,
  thumbnailDataUrl,
  type LinkError,
  type ShareStatus,
  type WakeMode,
} from '@cuecast/core';
import type { CreateLink, Link, UpdateLink } from '@cuecast/protocol';
import { useSyncExternalStore } from 'react';
import { api, refreshSession } from './api';
import { getRtcConfig } from './config';
import { getDeviceId } from './device';
import { askForViewerAlerts, onViewerPush, subscribePush } from './push';
import { refreshLibrary, store } from './library';
import { holdsSyncedRecord, startRecords, subscribeRecords } from './records';
import { getSession, subscribeSession } from './session';

/**
 * The tab's single sender. It serves every link marked "Keep sharing" whose recording lives in this
 * browser. Only one tab per browser serves at a time (Web Locks). The server wakes it with a Web
 * Push when a viewer arrives; without notification permission it long-polls instead.
 */

export interface SenderSnapshot {
  /** The links this user shares, newest first. Empty when signed out. */
  links: Link[];
  /** Those and the private ones other devices ask for, which this browser also serves. */
  allLinks: Link[];
  loaded: boolean;
  /** Live hosting status by slug, for links this tab serves. */
  statuses: Record<string, ShareStatus>;
  /** This tab holds the sender lock. Other tabs show "sharing from another tab". */
  leader: boolean;
  online: boolean;
  /** How viewers reach this tab: a push (no requests while idle) or a long-poll. */
  wakeMode: WakeMode;
  errors: Record<string, string>;
  /** The last attempt to load links failed (API unreachable). Retried every 10 s. */
  linksError: boolean;
}

let snap: SenderSnapshot = {
  links: [],
  allLinks: [],
  loaded: false,
  statuses: {},
  leader: false,
  online: false,
  wakeMode: 'poll',
  errors: {},
  linksError: false,
};
const listeners = new Set<() => void>();
const SERVER: SenderSnapshot = snap;

function set(patch: Partial<SenderSnapshot>): void {
  snap = { ...snap, ...patch };
  for (const l of listeners) l();
}

const ERROR_COPY: Record<LinkError, string> = {
  revoked: 'This link was revoked.',
  expired: 'This link has expired.',
  'not-found': 'This link no longer exists.',
  'not-owner': 'This link belongs to another account.',
  'taken-over': 'This link is now being shared from another device.',
};

let host: ShareHost | null = null;
let started = false;
let pollTimer: ReturnType<typeof setInterval> | null = null;

const signaling = httpSenderSignaling((path, init) =>
  fetch(`/api${path}`, { credentials: 'same-origin', cache: 'no-store', ...init }),
);

function getHost(): ShareHost {
  host ??= new ShareHost({
    signaling,
    deviceId: getDeviceId(),
    getRtcConfig,
    subscribePush,
    onUnauthenticated: refreshSession,
    onStatus: (s) => set({ statuses: { ...snap.statuses, [s.slug]: s } }),
    onConnectionChange: (online) => set({ online }),
    onModeChange: (wakeMode) => set({ wakeMode }),
    // One of your own devices asked for a video: its private link is new to this browser.
    onUnknownSlug: () => void refreshLinks().then(() => host?.wake()),
    onLinkError: (slug, error) => {
      const { [slug]: _gone, ...statuses } = snap.statuses;
      set({ statuses, errors: { ...snap.errors, [slug]: ERROR_COPY[error] } });
      void refreshLinks();
    },
  });
  return host;
}

const sharedOnly = (links: Link[]): Link[] => links.filter((l) => l.kind === 'share');

/** Links this browser can serve: active, keep sharing on, made on this device, recording present. */
async function eligibleSlugs(links: Link[]): Promise<Map<string, string>> {
  const deviceId = getDeviceId();
  const out = new Map<string, string>(); // slug -> recordingId
  for (const l of links) {
    if (l.status !== 'active' || !l.keepSharing || l.senderDeviceId !== deviceId) continue;
    if (await store.get(l.localRecordingId)) out.set(l.slug, l.localRecordingId);
  }
  return out;
}

/** Brings what this tab hosts in line with the server's view of the user's links. */
async function reconcile(): Promise<void> {
  if (!snap.leader || getSession().status !== 'signed-in') {
    host?.stop();
    host = null;
    set({ statuses: {}, online: false });
    return;
  }
  const want = await eligibleSlugs(snap.allLinks);
  const h = getHost();
  // Reachable for your other devices whenever this browser holds a video listed in your account.
  h.setStandby(holdsSyncedRecord());
  for (const slug of h.slugs) if (!want.has(slug)) h.unshare(slug);
  for (const [slug, recordingId] of want) {
    if (h.slugs.includes(slug)) continue;
    h.share(slug, async () => {
      // Re-read for every viewer so renames show up and a deleted recording stops being served.
      const r = await store.get(recordingId);
      const link = snap.allLinks.find((l) => l.slug === slug);
      if (!r || !link) return null;
      return {
        blob: r.blob,
        meta: {
          // Same recording, same bytes: lets a viewer resume a dropped download safely.
          fingerprint: `${r.id}:${r.size}:${r.createdAt}`,
          ...(r.codecMime ? { codecMime: r.codecMime } : {}),
          name: link.title,
          mime: r.mime,
          durationMs: r.durationMs,
          createdAt: r.createdAt,
          markers: r.markers,
          allowDownload: link.allowDownload,
        },
      };
    });
  }
  const statuses = Object.fromEntries(Object.entries(snap.statuses).filter(([s]) => want.has(s)));
  set({ statuses });
}

export async function refreshLinks(): Promise<void> {
  if (getSession().status !== 'signed-in') {
    set({ links: [], allLinks: [], loaded: true, linksError: false });
    await reconcile();
    return;
  }
  try {
    const { links } = await api<{ links: Link[] }>('/links');
    set({ links: sharedOnly(links), allLinks: links, loaded: true, linksError: false });
  } catch {
    // Keep the last good list on screen rather than claiming there are no links.
    set({ loaded: true, linksError: true });
  }
  await reconcile();
}

/** Starts the manager once per tab. Safe to call from any page. */
export function startSender(): void {
  if (started || typeof window === 'undefined') return;
  started = true;

  const becomeLeader = () => {
    set({ leader: true });
    void reconcile();
  };
  if (navigator.locks?.request) {
    // Held until the tab closes; the next tab in line takes over automatically.
    void navigator.locks.request('cuecast-sender', () => {
      becomeLeader();
      return new Promise<void>(() => {});
    });
  } else {
    becomeLeader();
  }

  subscribeSession(() => void refreshLinks());
  // Whether this browser holds a listed video changes what it has to stay reachable for.
  subscribeRecords(() => void reconcile());
  startRecords();
  void refreshLinks();
  // A viewer may be one of your own devices asking for a video, whose private link this browser
  // doesn't know yet: load the links first, then answer.
  onViewerPush(() => void refreshLinks().then(() => host?.wake()));
  // View counts and link status, only while someone is looking. Viewers don't depend on this.
  pollTimer = setInterval(() => {
    if (document.visibilityState === 'visible') void refreshLinks();
  }, 60_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void refreshLinks();
  });
  window.addEventListener('pagehide', () => {
    if (pollTimer) clearInterval(pollTimer);
    // Lets viewers see right away that this browser has stopped sharing.
    host?.stop();
  });
}

export function linkForRecording(recordingId: string): Link | undefined {
  const deviceId = getDeviceId();
  return snap.links.find(
    (l) =>
      l.localRecordingId === recordingId && l.senderDeviceId === deviceId && l.status === 'active',
  );
}

const inflightShares = new Map<string, Promise<Link>>();

/** Creates (or reuses) the link for a recording and starts hosting it. Requires sign-in. */
export function shareRecording(recordingId: string): Promise<Link> {
  // Asked during the click, so the browser can show the prompt. Allowing it switches this tab
  // from polling to push, which costs nothing while nobody is watching.
  void askForViewerAlerts().then((granted) => {
    if (granted && host && host.wakeMode === 'poll') restartHost();
  });
  // A double click or a remounted dialog shouldn't send two creates for the same recording.
  let p = inflightShares.get(recordingId);
  if (!p) {
    p = createShare(recordingId).finally(() => inflightShares.delete(recordingId));
    inflightShares.set(recordingId, p);
  }
  return p;
}

async function createShare(recordingId: string): Promise<Link> {
  const rec = await store.get(recordingId);
  if (!rec) throw new Error('Recording not found');
  const thumbnail = rec.thumb ? await thumbnailDataUrl(rec.thumb).catch(() => null) : null;
  const body: CreateLink = {
    localRecordingId: rec.id,
    senderDeviceId: getDeviceId(),
    title: rec.name,
    durationMs: rec.durationMs,
    sizeBytes: rec.size,
    mime: rec.mime,
    keepSharing: true,
    ...(thumbnail ? { thumbnail } : {}),
  };
  const { link } = await api<{ link: Link }>('/links', { method: 'POST', json: body });
  const { [link.slug]: _cleared, ...errors } = snap.errors;
  set({
    links: [link, ...snap.links.filter((l) => l.slug !== link.slug)],
    allLinks: [link, ...snap.allLinks.filter((l) => l.slug !== link.slug)],
    errors,
  });
  await reconcile();
  return link;
}

export async function updateLink(slug: string, patch: UpdateLink): Promise<Link> {
  const link = await api<Link>(`/links/${slug}`, { method: 'PATCH', json: patch });
  const swap = (all: Link[]) => all.map((l) => (l.slug === slug ? link : l));
  set({ links: swap(snap.links), allLinks: swap(snap.allLinks) });
  await reconcile();
  return link;
}

export async function revokeLink(slug: string): Promise<void> {
  const link = await api<Link>(`/links/${slug}/revoke`, { method: 'POST' });
  const swap = (all: Link[]) => all.map((l) => (l.slug === slug ? link : l));
  set({ links: swap(snap.links), allLinks: swap(snap.allLinks) });
  await reconcile();
}

export async function deleteLink(slug: string): Promise<void> {
  await api(`/links/${slug}`, { method: 'DELETE' });
  set({
    links: snap.links.filter((l) => l.slug !== slug),
    allLinks: snap.allLinks.filter((l) => l.slug !== slug),
  });
  await reconcile();
}

/** Rebuilds the host, e.g. after notifications were allowed, so it registers for push. */
export function restartHost(): void {
  host?.stop();
  host = null;
  set({ statuses: {} });
  void reconcile();
}

/** Call after the library changes so links for deleted recordings stop being hosted. */
export async function onLibraryChanged(): Promise<void> {
  await refreshLibrary();
  await reconcile();
}

export function useSender(): SenderSnapshot {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      startSender();
      return () => listeners.delete(cb);
    },
    () => snap,
    () => SERVER,
  );
}

/** Exposed for e2e tests. */
export const senderTestHooks = { snapshot: () => snap };
