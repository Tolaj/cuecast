'use client';

import { formatBytes, formatDuration } from '@cuecast/core';
import Link from 'next/link';
import { useExtensionRecordings } from '@/lib/extension';
import { shortDate } from './actions';

/** Recordings made with the Chrome extension. Shown only when the extension is installed here. */
export function ExtensionRecordings() {
  const { installed, recordings, error } = useExtensionRecordings();
  if (!installed || (!recordings.length && !error)) return null;
  return (
    <section aria-labelledby="ext-title" className="mt-12 flex flex-col gap-4">
      <div>
        <h2 id="ext-title" className="text-[22px] font-bold">
          In the Chrome extension
        </h2>
        <p className="text-sm text-muted">
          Saved by the Cuecast extension in this browser. Watch them here; share or delete them from
          the extension.
        </p>
      </div>
      {error ? (
        <p className="text-sm text-warn">{error}</p>
      ) : (
        <ul className="flex flex-col gap-3" data-testid="extension-recordings">
          {recordings.map((r) => (
            <li key={r.id}>
              <Link
                href={`/library/ext/${r.id}`}
                className="flex items-center gap-4 rounded-[20px] border border-line p-3.5 hover:bg-raised"
              >
                <span className="relative h-[63px] w-28 shrink-0 overflow-hidden rounded-xl thumb-placeholder">
                  {r.thumb && <img src={r.thumb} alt="" className="h-full w-full object-cover" />}
                  <span className="absolute bottom-1.5 right-2 font-mono text-[11px] text-white drop-shadow">
                    {formatDuration(r.durationMs)}
                  </span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{r.name}</span>
                  <span className="block text-[13px] text-faint">
                    {shortDate(r.createdAt)} · {formatBytes(r.size)}
                    {r.markers.length > 0 &&
                      ` · ${r.markers.length} ${r.markers.length === 1 ? 'chapter' : 'chapters'}`}
                  </span>
                </span>
                <span className="text-[13px] font-semibold">Watch</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
