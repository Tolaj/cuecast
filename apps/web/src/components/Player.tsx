'use client';

import { fixDuration } from '@cuecast/core';
import type { Marker } from '@cuecast/protocol';
import { Spinner, cx } from '@cuecast/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChapterList, MarkerTrack } from './MarkerTrack';

/**
 * Video with marker ticks and a chapter list. Plays either a finished blob (it owns that object URL
 * and revokes it on unmount) or a live MediaSource URL that the caller owns (progressive playback).
 */
export function Player({
  blob,
  streamSrc,
  markers,
  durationMs,
  autoPlay = false,
  className,
  footer,
}: {
  blob?: Blob | undefined;
  streamSrc?: string | undefined;
  markers: Marker[];
  durationMs: number;
  autoPlay?: boolean;
  className?: string;
  footer?: ReactNode;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [currentMs, setCurrentMs] = useState(0);
  const [buffering, setBuffering] = useState(true);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || (!blob && !streamSrc)) return;
    const owned = blob ? URL.createObjectURL(blob) : null;
    // MSE already knows the duration; MediaRecorder blobs need the seek trick.
    if (owned) fixDuration(v);
    v.src = owned ?? streamSrc!;
    if (autoPlay) void v.play().catch(() => {});
    return () => {
      v.pause();
      v.removeAttribute('src');
      v.load();
      if (owned) URL.revokeObjectURL(owned);
    };
  }, [blob, streamSrc, autoPlay]);

  const seek = (ms: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = ms / 1000;
    void v.play().catch(() => {});
  };

  const hasChapters = markers.length > 0;

  return (
    <div className={cx('grid', hasChapters && 'lg:grid-cols-[1fr_300px]', className)}>
      <div className="relative bg-black">
        {buffering && (
          <div
            role="status"
            className="pointer-events-none absolute inset-x-0 top-0 z-10 grid aspect-video place-items-center text-white"
          >
            <Spinner className="h-9 w-9" />
            <span className="sr-only">Loading video</span>
          </div>
        )}
        <video
          ref={videoRef}
          controls
          playsInline
          data-testid="player"
          data-streaming={streamSrc ? 'true' : undefined}
          className="aspect-video w-full bg-black"
          onLoadStart={() => setBuffering(true)}
          onWaiting={() => setBuffering(true)}
          onLoadedData={() => setBuffering(false)}
          onCanPlay={() => setBuffering(false)}
          onPlaying={() => setBuffering(false)}
          onSeeked={() => setBuffering(false)}
          onError={() => setBuffering(false)}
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
                <span className="text-xs tabular-nums text-muted">{markers.length}</span>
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
