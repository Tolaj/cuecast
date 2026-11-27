'use client';

import { ShareHost, randomId, type ShareStatus } from '@cuecast/core';
import { useSyncExternalStore } from 'react';
import { WS_URL, getRtcConfig } from './config';
import { store } from './library';

/**
 * The tab's single sender. One WebSocket hosts every shared recording.
 * Phase 2 replaces secret-based hosting with authenticated `keep sharing` links.
 */
type Snapshot = {
  online: boolean;
  statuses: Record<string, ShareStatus>;
  errors: Record<string, string>;
};

let snapshot: Snapshot = { online: false, statuses: {}, errors: {} };
const listeners = new Set<() => void>();
const EMPTY: Snapshot = { online: false, statuses: {}, errors: {} };

function set(patch: Partial<Snapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const l of listeners) l();
}

let host: ShareHost | null = null;

function getHost(): ShareHost {
  host ??= new ShareHost({
    wsUrl: WS_URL,
    getRtcConfig,
    onStatus: (s) => set({ statuses: { ...snapshot.statuses, [s.recordingId]: s } }),
    onConnectionChange: (online) => set({ online }),
    onLinkError: (id) => {
      const { [id]: _gone, ...statuses } = snapshot.statuses;
      set({
        statuses,
        errors: {
          ...snapshot.errors,
          [id]: 'This recording is now being shared from another tab.',
        },
      });
    },
  });
  return host;
}

export async function startSharing(recordingId: string): Promise<void> {
  const rec = await store.get(recordingId);
  if (!rec) throw new Error('Recording not found');
  let secret = rec.shareSecret;
  if (!secret) {
    secret = randomId(24);
    await store.update(recordingId, { shareSecret: secret });
  }
  const { [recordingId]: _cleared, ...errors } = snapshot.errors;
  set({
    errors,
    statuses: {
      ...snapshot.statuses,
      [recordingId]: { recordingId, slug: null, sending: 0, delivered: 0 },
    },
  });
  getHost().share(recordingId, secret, async () => {
    // Re-read on each viewer so a rename shows up and a deleted recording stops being served.
    const r = await store.get(recordingId);
    if (!r) return null;
    return {
      blob: r.blob,
      meta: {
        name: r.name,
        mime: r.mime,
        durationMs: r.durationMs,
        createdAt: r.createdAt,
        markers: r.markers,
        allowDownload: true,
      },
    };
  });
}

export function stopSharing(recordingId: string): void {
  host?.unshare(recordingId);
  const { [recordingId]: _gone, ...statuses } = snapshot.statuses;
  set({ statuses });
}

export function useSharing(): Snapshot {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => snapshot,
    () => EMPTY,
  );
}

/** Exposed for tests. */
export const sharingTestHooks = { getSnapshot: () => snapshot };
