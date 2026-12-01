/** How sharp and how smooth a recording is. */
export type Resolution = 'original' | '1080p' | '720p';
export type FrameRate = 30 | 60;
export interface VideoQuality {
  /** `original` records the surface at its own size. */
  resolution: Resolution;
  frameRate: FrameRate;
}

export const RESOLUTIONS: readonly Resolution[] = ['original', '1080p', '720p'];
export const FRAME_RATES: readonly FrameRate[] = [30, 60];
export const DEFAULT_QUALITY: VideoQuality = { resolution: 'original', frameRate: 30 };

export const resolutionLabel = (r: Resolution): string => (r === 'original' ? 'Original' : r);

/** A saved or received value as a quality, falling back to the default for anything unknown. */
export function toQuality(resolution: unknown, frameRate: unknown): VideoQuality {
  return {
    resolution: RESOLUTIONS.find((r) => r === resolution) ?? DEFAULT_QUALITY.resolution,
    frameRate: FRAME_RATES.find((f) => f === Number(frameRate)) ?? DEFAULT_QUALITY.frameRate,
  };
}

const LIMITS = { '1080p': [1920, 1080], '720p': [1280, 720] } as const;

/** Capture constraints: the browser scales the picture down to fit, never up. */
export function videoConstraints({ resolution, frameRate }: VideoQuality): MediaTrackConstraints {
  const limit = resolution === 'original' ? null : LIMITS[resolution];
  return {
    frameRate: { ideal: frameRate, max: frameRate },
    ...(limit ? { width: { max: limit[0] }, height: { max: limit[1] } } : {}),
  };
}

export function videoBitrate({ resolution, frameRate }: VideoQuality): number {
  const base = resolution === '720p' ? 3_000_000 : 5_000_000;
  return frameRate === 60 ? base * 1.5 : base;
}
