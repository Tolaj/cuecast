'use client';

import { fixDuration } from '@cuecast/core';
import type { Marker } from '@cuecast/protocol';
import { Spinner, cx } from '@cuecast/ui';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { MarkerTrack } from './MarkerTrack';

export interface Playback {
  videoRef: RefObject<HTMLVideoElement | null>;
  currentMs: number;
  setCurrentMs: (ms: number) => void;
  seek: (ms: number) => void;
}

/** Shared between the video and a chapter list placed elsewhere on the page. */
export function usePlayback(): Playback {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [currentMs, setCurrentMs] = useState(0);
  const seek = useCallback((ms: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = ms / 1000;
    void v.play().catch(() => {});
  }, []);
  return { videoRef, currentMs, setCurrentMs, seek };
}

/**
 * Video with marker ticks. Plays either a finished blob (it owns that object URL and revokes it on
 * unmount) or a live MediaSource URL that the caller owns (progressive playback).
 */
export function Player({
  playback,
  blob,
  streamSrc,
  markers,
  durationMs,
  autoPlay = false,
  className,
}: {
  playback: Playback;
  blob?: Blob | undefined;
  streamSrc?: string | undefined;
  markers: Marker[];
  durationMs: number;
  autoPlay?: boolean;
  className?: string;
}) {
  const { videoRef } = playback;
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
  }, [blob, streamSrc, autoPlay, videoRef]);

  return (
    <div className={cx('overflow-hidden rounded-[20px] border border-line bg-black', className)}>
      <div className="relative">
        {buffering && (
          <div
            role="status"
            className="pointer-events-none absolute inset-0 z-10 grid place-items-center text-white"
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
          onTimeUpdate={(e) => playback.setCurrentMs(e.currentTarget.currentTime * 1000)}
        />
      </div>
      {markers.length > 0 && (
        <div className="px-4 pb-3 pt-1">
          <MarkerTrack
            markers={markers}
            durationMs={durationMs}
            currentMs={playback.currentMs}
            onSeek={playback.seek}
          />
        </div>
      )}
    </div>
  );
}
