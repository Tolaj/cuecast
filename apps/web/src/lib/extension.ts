'use client';

import type { Marker } from '@cuecast/protocol';
import { useSyncExternalStore } from 'react';

/**
 * Recordings stored in the Cuecast Chrome extension. The extension's site bridge (a content script
 * that runs only on this site) answers window messages, so the page can list and play them. The
 * video stays in the extension; this only reads it.
 */
export interface ExtensionRecording {
  id: string;
  name: string;
  createdAt: number;
  durationMs: number;
  size: number;
  mime: string;
  codecMime?: string;
  markers: Marker[];
  /** A data: URL, or null. */
  thumb: string | null;
}

const FROM_PAGE = 'cuecast-page';
const FROM_EXT = 'cuecast-ext';
const CHUNK = 4 * 1024 * 1024;

let installed = false;
let present = false;
let nextId = 1;
const presenceWaiters = new Set<() => void>();
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function install(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('message', (e: MessageEvent) => {
    if (e.source !== window || e.origin !== location.origin) return;
    const d = e.data as {
      source?: string;
      type?: string;
      reqId?: number;
      ok?: boolean;
      result?: unknown;
      error?: string;
    } | null;
    if (!d || d.source !== FROM_EXT) return;
    if (d.type === 'hello') {
      present = true;
      for (const w of presenceWaiters) w();
      presenceWaiters.clear();
    } else if (d.type === 'reply' && typeof d.reqId === 'number') {
      const p = pending.get(d.reqId);
      if (!p) return;
      pending.delete(d.reqId);
      if (d.ok) p.resolve(d.result);
      else p.reject(new Error(d.error || 'The extension could not answer.'));
    }
  });
}

/** Whether the extension is installed in this browser (it says hello within a moment). */
export function detectExtension(timeoutMs = 800): Promise<boolean> {
  install();
  if (present) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      presenceWaiters.delete(done);
      resolve(present);
    }, timeoutMs);
    presenceWaiters.add(done);
    window.postMessage({ source: FROM_PAGE, type: 'ping' }, location.origin);
  });
}

function ask<T>(msg: Record<string, unknown>, timeoutMs = 30_000): Promise<T> {
  install();
  const reqId = nextId++;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(reqId);
      reject(new Error('The extension did not answer.'));
    }, timeoutMs);
    pending.set(reqId, {
      resolve: (v) => {
        clearTimeout(timer);
        resolve(v as T);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    window.postMessage({ source: FROM_PAGE, reqId, ...msg }, location.origin);
  });
}

export const listExtensionRecordings = () => ask<ExtensionRecording[]>({ type: 'list' });

/** Reads one recording's video out of the extension, a few MB at a time. */
export async function loadExtensionRecording(
  rec: ExtensionRecording,
  onProgress?: (fraction: number) => void,
): Promise<Blob> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let offset = 0; offset < rec.size; offset += CHUNK) {
    const { data } = await ask<{ size: number; data: string }>({
      type: 'chunk',
      id: rec.id,
      offset,
      length: Math.min(CHUNK, rec.size - offset),
    });
    const bin = atob(data);
    const bytes = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    parts.push(bytes);
    onProgress?.(Math.min(1, (offset + bytes.length) / rec.size));
  }
  return new Blob(parts, { type: rec.mime });
}

export interface ExtensionLibrary {
  /** undefined while checking. */
  installed: boolean | undefined;
  recordings: ExtensionRecording[];
  error: string | null;
}

export const renameExtensionRecording = (id: string, name: string) =>
  ask<true>({ type: 'rename', id, name }).then(() => refreshExtensionRecordings());

export const deleteExtensionRecording = (id: string) =>
  ask<true>({ type: 'delete', id }).then(() => refreshExtensionRecordings());

/** Makes (or reuses) the link for a recording in the extension, which has to be signed in. */
export const shareExtensionRecording = (id: string) =>
  ask<{ url: string; slug: string }>({ type: 'share', id }, 60_000);

/** The extension's recordings, kept up to date: it says so when one is saved, renamed or deleted. */
let library: ExtensionLibrary = { installed: undefined, recordings: [], error: null };
const subscribers = new Set<() => void>();
const SERVER_LIBRARY: ExtensionLibrary = library;
let started = false;
let refreshing: Promise<void> | null = null;
let again = false;

function publish(next: ExtensionLibrary): void {
  library = next;
  for (const s of subscribers) s();
}

/** Reads the list again. Calls made while one is running share a single follow-up read. */
export function refreshExtensionRecordings(): Promise<void> {
  if (refreshing) {
    again = true;
    return refreshing;
  }
  refreshing = (async () => {
    try {
      if (!(await detectExtension())) {
        publish({ installed: false, recordings: [], error: null });
        return;
      }
      try {
        const recordings = await listExtensionRecordings();
        recordings.sort((a, b) => b.createdAt - a.createdAt);
        publish({ installed: true, recordings, error: null });
      } catch (e) {
        publish({ installed: true, recordings: library.recordings, error: (e as Error).message });
      }
    } finally {
      refreshing = null;
      if (again) {
        again = false;
        void refreshExtensionRecordings();
      }
    }
  })();
  return refreshing;
}

function start(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  install();
  window.addEventListener('message', (e: MessageEvent) => {
    const d = e.data as { source?: string; type?: string } | null;
    if (e.source === window && e.origin === location.origin && d?.source === FROM_EXT) {
      if (d.type === 'changed') void refreshExtensionRecordings();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && library.installed) {
      void refreshExtensionRecordings();
    }
  });
  void refreshExtensionRecordings();
}

export function useExtensionRecordings(): ExtensionLibrary {
  return useSyncExternalStore(
    (cb) => {
      subscribers.add(cb);
      start();
      return () => subscribers.delete(cb);
    },
    () => library,
    () => SERVER_LIBRARY,
  );
}
