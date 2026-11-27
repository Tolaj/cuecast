import { z } from 'zod';

export const markerSchema = z.object({
  atMs: z.number().int().nonnegative(),
  label: z.string().min(1).max(200),
});
export type Marker = z.infer<typeof markerSchema>;

/** Metadata about a recording. Never carries the video bytes. */
export const recordingMetaSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(200),
  createdAt: z.number().int().nonnegative(),
  durationMs: z.number().nonnegative(),
  mime: z.string().min(1).max(100),
  size: z.number().int().nonnegative(),
  markers: z.array(markerSchema).max(1000).default([]),
});
export type RecordingMeta = z.infer<typeof recordingMetaSchema>;
