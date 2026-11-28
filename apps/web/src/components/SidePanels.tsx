'use client';

import {
  formatBytes,
  getStorageUsage,
  requestPersistentStorage,
  type StorageUsage,
} from '@cuecast/core';
import { useEffect, useState } from 'react';
import { useLibrary } from '@/lib/library';

/** One quiet line under the library title: how much space is used, and keeping recordings safe. */
export function StorageLine() {
  const { recordings } = useLibrary();
  const [usage, setUsage] = useState<StorageUsage | null>(null);

  useEffect(() => {
    void getStorageUsage().then(setUsage);
  }, [recordings]);

  if (!usage) return null;
  return (
    <p className="text-sm text-muted">
      <span className="tabular-nums">
        {formatBytes(usage.usage)} used of {formatBytes(usage.quota)}
      </span>
      {usage.persisted ? (
        <span> · Kept safe from automatic cleanup</span>
      ) : (
        <>
          {' · '}
          <button
            type="button"
            className="font-medium text-ink underline decoration-line underline-offset-4 hover:decoration-ink"
            title="Without this, the browser may clear recordings when space runs low"
            onClick={async () => {
              await requestPersistentStorage();
              setUsage(await getStorageUsage());
            }}
          >
            Keep my recordings
          </button>
        </>
      )}
    </p>
  );
}
