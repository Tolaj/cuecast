// MP4/H.264 first: it plays everywhere, including Safari and phones. WebM is the fallback.
export const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1,opus',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4',
] as const;

export function pickMime(isTypeSupported: (type: string) => boolean): string {
  return MIME_CANDIDATES.find((t) => isTypeSupported(t)) ?? '';
}

/** The container type without codec parameters, e.g. `video/mp4`. */
export const baseMime = (mime: string): string => mime.split(';')[0]?.trim() || 'video/webm';
