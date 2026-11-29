'use client';

import type { Marker } from '@cuecast/protocol';
import { useEffect, useState } from 'react';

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

export function useExtensionRecordings(): ExtensionLibrary {
  const [state, setState] = useState<ExtensionLibrary>({
    installed: undefined,
    recordings: [],
    error: null,
  });
  useEffect(() => {
    let alive = true;
    void (async () => {
      const found = await detectExtension();
      if (!found) {
        if (alive) setState({ installed: false, recordings: [], error: null });
        return;
      }
      try {
        const recordings = await listExtensionRecordings();
        recordings.sort((a, b) => b.createdAt - a.createdAt);
        if (alive) setState({ installed: true, recordings, error: null });
      } catch (e) {
        if (alive) setState({ installed: true, recordings: [], error: (e as Error).message });
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  return state;
}
