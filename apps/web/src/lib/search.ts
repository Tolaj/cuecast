'use client';

import { useSyncExternalStore } from 'react';

/** What the search box at the top of the app says. The library filters by it. */
let query = '';
const listeners = new Set<() => void>();

export function setSearch(next: string): void {
  query = next;
  for (const l of listeners) l();
}

export function useSearch(): string {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => query,
    () => '',
  );
}
