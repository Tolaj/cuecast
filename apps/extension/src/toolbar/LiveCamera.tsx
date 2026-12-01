import { useEffect, useRef } from 'react';

/** The live camera as a video, in whichever window it is rendered. */
export function LiveCamera({
  stream,
  className,
  onPlaying,
}: {
  stream: MediaStream;
  className?: string;
  onPlaying: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.srcObject = stream;
    void video.play().catch(() => {});
    return () => {
      video.srcObject = null;
    };
  }, [stream]);
  return (
    <video
      ref={ref}
      muted
      autoPlay
      playsInline
      aria-hidden="true"
      className={className}
      onPlaying={onPlaying}
    />
  );
}
