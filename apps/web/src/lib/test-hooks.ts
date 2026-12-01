'use client';

import type { StoredRecording } from '@cuecast/core';
import { saveRecording, store } from './library';
import { senderTestHooks, shareRecording } from './sender';

export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export const e2eEnabled = (): boolean => process.env.NEXT_PUBLIC_E2E === '1';

/**
 * E2E helpers, only installed when the build sets NEXT_PUBLIC_E2E=1.
 * They let Playwright seed large files without recording for minutes.
 */
export function installTestHooks(): void {
  if (!e2eEnabled()) return;
  (window as unknown as { __cuecast: unknown }).__cuecast = {
    /** Seeds `size` deterministic bytes as a recording and returns its id and SHA-256. */
    async seed(size: number, name = 'Seeded recording') {
      const bytes = new Uint8Array(size);
      for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) & 0xff;
      const blob = new Blob([bytes], { type: 'video/webm' });
      const rec: StoredRecording = {
        id: crypto.randomUUID(),
        name,
        createdAt: Date.now(),
        durationMs: 1000,
        mime: 'video/webm',
        size,
        markers: [],
        blob,
        thumb: null,
      };
      // Like a real recording: the account's record follows.
      await saveRecording(rec);
      return { id: rec.id, sha256: await sha256Hex(blob) };
    },
    /** Ids of recordings in this browser, newest first. */
    async ids() {
      return (await store.list()).map((r) => r.id);
    },
    async digest(id: string) {
      const r = await store.get(id);
      return r ? sha256Hex(r.blob) : null;
    },
    /** Creates the link and resolves with its slug. */
    async share(id: string) {
      return (await shareRecording(id)).slug;
    },
    /** True once this tab hosts the slug. */
    hosted(slug: string) {
      return !!senderTestHooks.snapshot().statuses[slug]?.hosted;
    },
  };
}
