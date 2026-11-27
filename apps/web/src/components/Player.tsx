'use client';

import { fixDuration } from '@cuecast/core';
import type { Marker } from '@cuecast/protocol';
import { cx } from '@cuecast/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChapterList, MarkerTrack } from './MarkerTrack';

/**
 * Video with marker ticks and a chapter list. Owns the object URL for the blob and
 * revokes it on unmount so large recordings don't leak memory.
 */
export function Player({
  blob,
  markers,
  durationMs,
  autoPlay = false,
  className,
  footer,
}: {
  blob: Blob;
  markers: Marker[];
  durationMs: number;
  autoPlay?: boolean;
  className?: string;
  footer?: ReactNode;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [currentMs, setCurrentMs] = useState(0);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const url = URL.createObjectURL(blob);
    fixDuration(v);
    v.src = url;
    if (autoPlay) void v.play().catch(() => {});
    return () => {
      v.pause();
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
    };
  }, [blob, autoPlay]);

  const seek = (ms: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = ms / 1000;
    void v.play().catch(() => {});
  };

  const hasChapters = markers.length > 0;

  return (
    <div className={cx('grid', hasChapters && 'lg:grid-cols-[1fr_300px]', className)}>
      <div className="bg-black">
        <video
          ref={videoRef}
          controls
          playsInline
          data-testid="player"
          className="aspect-video w-full bg-black"
          onTimeUpdate={(e) => setCurrentMs(e.currentTarget.currentTime * 1000)}
        />
        {hasChapters && (
          <div className="px-4 pb-3 pt-1">
            <MarkerTrack
              markers={markers}
              durationMs={durationMs}
              currentMs={currentMs}
              onSeek={seek}
            />
          </div>
        )}
      </div>
      {(hasChapters || footer) && (
        <aside className="border-line lg:border-l">
          {hasChapters && (
            <>
              <div className="flex items-center justify-between px-5 pb-2 pt-4">
                <h3 className="text-sm font-semibold">Chapters</h3>
                <span className="font-mono text-xs text-muted">{markers.length}</span>
              </div>
              <ChapterList markers={markers} currentMs={currentMs} onSeek={seek} />
            </>
          )}
          {footer}
        </aside>
      )}
    </div>
  );
}
