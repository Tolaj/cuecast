'use client';

import {
  formatBytes,
  getStorageUsage,
  requestPersistentStorage,
  type StorageUsage,
} from '@cuecast/core';
import { Button, Card, CheckIcon, ProgressBar } from '@cuecast/ui';
import { useEffect, useState } from 'react';
import { useLibrary } from '@/lib/library';

export function StorageCard() {
  const { recordings } = useLibrary();
  const [usage, setUsage] = useState<StorageUsage | null>(null);

  useEffect(() => {
    void getStorageUsage().then(setUsage);
  }, [recordings]);

  if (!usage) return null;
  const pct = usage.quota ? (usage.usage / usage.quota) * 100 : 0;

  return (
    <Card className="p-5">
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium">Storage on this device</span>
        {usage.persisted && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-ok-soft px-2 py-0.5 text-[11px] font-medium text-ok">
            <CheckIcon width={12} height={12} />
            Kept
          </span>
        )}
      </div>
      <div className="mt-4">
        <ProgressBar value={Math.max(pct, 1)} label="Storage used" />
      </div>
      <p className="mt-2.5 font-mono text-xs text-muted">
        {formatBytes(usage.usage)} of {formatBytes(usage.quota)} available
      </p>
      {usage.persisted ? (
        <p className="mt-3 text-xs leading-relaxed text-muted">
          The browser won&apos;t clear these when space runs low. Export anything you can&apos;t
          lose.
        </p>
      ) : (
        <>
          <p className="mt-3 text-xs leading-relaxed text-muted">
            This browser may clear recordings when space runs low. Ask it to keep them, and download
            anything important.
          </p>
          <Button
            size="sm"
            className="mt-3"
            onClick={async () => {
              await requestPersistentStorage();
              setUsage(await getStorageUsage());
            }}
          >
            Keep my recordings
          </Button>
        </>
      )}
    </Card>
  );
}

export function HowLinksWork() {
  const steps = [
    'Share a recording to get a link.',
    'The video goes straight from this browser to theirs.',
    'It works while Cuecast is open here.',
  ];
  return (
    <Card className="p-5 text-sm">
      <p className="font-medium">How links work</p>
      <ol className="mt-3 space-y-2.5 text-muted">
        {steps.map((s, i) => (
          <li key={s} className="flex gap-3">
            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-raised font-mono text-[11px] text-ink">
              {i + 1}
            </span>
            {s}
          </li>
        ))}
      </ol>
    </Card>
  );
}
