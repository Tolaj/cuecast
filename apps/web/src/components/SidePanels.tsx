'use client';

import {
  formatBytes,
  getStorageUsage,
  requestPersistentStorage,
  type StorageUsage,
} from '@cuecast/core';
import { Button, CheckIcon, Skeleton } from '@cuecast/ui';
import { useEffect, useState } from 'react';
import { useLibrary } from '@/lib/library';
import { toast } from '@/lib/toast';

function useStorage() {
  const { recordings } = useLibrary();
  // undefined while loading, null if the browser can't say.
  const [usage, setUsage] = useState<StorageUsage | null | undefined>(undefined);
  useEffect(() => {
    void getStorageUsage().then(setUsage);
  }, [recordings]);
  return [usage, setUsage] as const;
}

/** Space used, under the library title. */
export function StorageLine() {
  const [usage] = useStorage();
  if (usage === undefined) return <Skeleton className="mt-1 h-4 w-56" />;
  if (!usage) return null;
  return (
    <p className="text-sm tabular-nums text-muted">
      {formatBytes(usage.usage)} used of {formatBytes(usage.quota)} on this computer
    </p>
  );
}

/** Space used, as a thin bar for the menu. */
export function StorageMeter() {
  const [usage] = useStorage();
  if (!usage) return null;
  const share = Math.min(100, Math.max(1, Math.round((usage.usage / usage.quota) * 100)));
  return (
    <div className="px-2 text-xs text-muted" title="Recordings are kept in this browser">
      <div className="mb-1.5 flex justify-between tabular-nums">
        <span>On this device</span>
        <span>{formatBytes(usage.usage)}</span>
      </div>
      <div
        role="progressbar"
        aria-label="Space used"
        aria-valuenow={share}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1 overflow-hidden rounded-full bg-line"
      >
        <div className="h-full rounded-full bg-ink" style={{ width: `${share}%` }} />
      </div>
    </div>
  );
}

/**
 * Asks the browser not to clear recordings when the disk fills up. Always visible, so people can
 * see whether their recordings are protected.
 */
export function KeepRecordingsButton() {
  const [usage, setUsage] = useStorage();
  if (usage === undefined) return <Skeleton className="h-10 w-44" />;
  if (!usage) return null;
  if (usage.persisted) {
    return (
      <span
        className="inline-flex h-10 items-center gap-2 rounded-full bg-ok-soft px-4 text-[13px] font-medium text-ok"
        title="The browser won't clear these when space runs low. Download anything you can't lose."
      >
        <CheckIcon width={16} height={16} />
        Recordings kept
      </span>
    );
  }
  return (
    <Button
      title="Without this, the browser may clear recordings when space runs low"
      onClick={async () => {
        const granted = await requestPersistentStorage();
        setUsage(await getStorageUsage());
        if (!granted) {
          toast(
            "The browser said no for now. It usually agrees once you've used Cuecast a bit.",
            'warn',
          );
        }
      }}
    >
      Keep my recordings
    </Button>
  );
}
