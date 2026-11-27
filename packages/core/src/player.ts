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

/**
 * A JPEG data URL no larger than `maxBytes` (decoded), for link previews. Steps the width and
 * quality down until it fits. Returns null if even the smallest attempt is too big.
 */
export async function thumbnailDataUrl(source: Blob, maxBytes = 40 * 1024): Promise<string | null> {
  const bitmap = await createImageBitmap(source);
  try {
    for (const width of [480, 400, 320, 240]) {
      for (const quality of [0.75, 0.6, 0.45]) {
        const h =
          Math.round((bitmap.height / bitmap.width) * width) || Math.round((width * 9) / 16);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = h;
        canvas.getContext('2d')?.drawImage(bitmap, 0, 0, width, h);
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', quality));
        if (blob && blob.size <= maxBytes) {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let bin = '';
          for (let i = 0; i < bytes.length; i += 0x8000)
            bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          return `data:image/jpeg;base64,${btoa(bin)}`;
        }
      }
    }
    return null;
  } finally {
    bitmap.close();
  }
}

/** Grabs the current frame of a live video track as a PNG. */
export async function captureFrame(
  track: MediaStreamTrack,
): Promise<{ blob: Blob; width: number; height: number }> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream([track]);
  try {
    await video.play();
    if (!video.videoWidth)
      await new Promise((r) => video.addEventListener('resize', r, { once: true }));
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')?.drawImage(video, 0, 0);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) throw new Error('Could not encode screenshot');
    return { blob, width: canvas.width, height: canvas.height };
  } finally {
    video.pause();
    video.srcObject = null;
  }
}

/** Base64 of a blob slice without blowing the call stack on large inputs. */
export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}
