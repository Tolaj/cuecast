'use client';

import { RecordingStore, type StoredRecording } from '@cuecast/core';
import { useSyncExternalStore } from 'react';

/** One IndexedDB handle per tab. Recordings live only here, never on a server. */
export const store = new RecordingStore('cuecast');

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
}

export async function deleteRecording(id: string): Promise<void> {
  await store.delete(id);
  await refreshLibrary();
}

export async function saveRecording(rec: StoredRecording): Promise<void> {
  await store.save(rec);
  await refreshLibrary();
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
