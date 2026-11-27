export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let n = bytes;
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1024 && i < units.length - 1);
  return `${n.toFixed(n >= 10 ? 0 : 1)} ${units[i]}`;
}

export const extFor = (mime = ''): 'mp4' | 'webm' => (mime.includes('mp4') ? 'mp4' : 'webm');

export function safeFilename(name: string | undefined): string {
  return (
    (name ?? 'recording')
      .replace(/[\\/:*?"<>|]+/g, '-')
      .trim()
      .slice(0, 100) || 'recording'
  );
}

export function defaultRecordingName(at: number): string {
  return `Recording ${new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;
}

/** URL-safe random string, used for share secrets. */
export function randomId(bytes = 24): string {
  const arr = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...arr))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}
