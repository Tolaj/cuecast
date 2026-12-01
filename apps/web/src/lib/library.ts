'use client';

import { RecordingStore, type StoredRecording } from '@cuecast/core';
import { useSyncExternalStore } from 'react';

/** One IndexedDB handle per tab. Recordings live only here, never on a server. */
export const store = new RecordingStore('cuecast');
// Another tab saved, renamed or deleted something.
if (typeof window !== 'undefined') store.onChange(() => void refreshLibrary());

interface LibraryState {
  loaded: boolean;
  recordings: StoredRecording[];
}

let state: LibraryState = { loaded: false, recordings: [] };
const listeners = new Set<() => void>();
const SERVER_STATE: LibraryState = { loaded: false, recordings: [] };

function emit(): void {
  for (const l of listeners) l();
}

/** Told when a recording is saved, renamed or deleted in this browser, so the account's records follow. */
export interface LibraryHooks {
  saved?: (rec: StoredRecording) => void;
  renamed?: (id: string, name: string) => void;
  deleted?: (id: string) => void;
}
let hooks: LibraryHooks = {};
export function setLibraryHooks(next: LibraryHooks): void {
  hooks = next;
}

export async function refreshLibrary(): Promise<void> {
  const recordings = await store.list();
  state = { loaded: true, recordings };
  emit();
}

export async function updateRecording(
  id: string,
  patch: Parameters<RecordingStore['update']>[1],
): Promise<void> {
  await store.update(id, patch);
  await refreshLibrary();
  if (patch.name) hooks.renamed?.(id, patch.name);
}

export async function deleteRecording(id: string): Promise<void> {
  await store.delete(id);
  await refreshLibrary();
  hooks.deleted?.(id);
}

export async function saveRecording(rec: StoredRecording): Promise<void> {
  await store.save(rec);
  await refreshLibrary();
  hooks.saved?.(rec);
}

export function useLibrary(): LibraryState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      if (!state.loaded) void refreshLibrary();
      return () => listeners.delete(cb);
    },
    () => state,
    () => SERVER_STATE,
  );
}
