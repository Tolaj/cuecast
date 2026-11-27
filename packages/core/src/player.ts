/**
 * MediaRecorder output often has no duration in its header, which breaks the seek bar.
 * Seeking far past the end forces the browser to work out the real duration.
 * Call before setting `video.src`.
 */
export function fixDuration(video: HTMLVideoElement): void {
  video.addEventListener(
    'loadedmetadata',
    () => {
      if (video.duration !== Infinity && !Number.isNaN(video.duration)) return;
      const reset = () => {
        video.removeEventListener('timeupdate', reset);
        video.currentTime = 0;
      };
      video.addEventListener('timeupdate', reset);
      video.currentTime = 1e101;
    },
    { once: true },
  );
}

/** Grabs a JPEG frame near the start of a video blob. */
export function makeThumbnail(
  blob: Blob,
  { width = 480, atSeconds = 0.3, quality = 0.75, timeoutMs = 8000 } = {},
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    const cleanup = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Thumbnail timed out'));
    }, timeoutMs);
    v.onloadeddata = () => {
      v.currentTime = atSeconds;
    };
    v.onseeked = () => {
      const h = Math.round((v.videoHeight / v.videoWidth) * width) || Math.round((width * 9) / 16);
      const c = document.createElement('canvas');
      c.width = width;
      c.height = h;
      c.getContext('2d')?.drawImage(v, 0, 0, width, h);
      c.toBlob(
        (b) => {
          cleanup();
          if (b) resolve(b);
          else reject(new Error('Could not encode thumbnail'));
        },
        'image/jpeg',
        quality,
      );
    };
    v.onerror = () => {
      cleanup();
      reject(new Error('Could not decode video for thumbnail'));
    };
    v.src = url;
  });
}

/** Triggers a browser download of a blob. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
