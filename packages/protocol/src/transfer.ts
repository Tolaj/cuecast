import { z } from 'zod';
import { markerSchema } from './recording';

/** Size of each binary DataChannel message. 64 KB works across Chrome, Firefox and Safari. */
export const TRANSFER_CHUNK = 64 * 1024;
/** How much of the blob is read into memory at a time. */
export const TRANSFER_READ_SIZE = 1024 * 1024;
/** Stop sending above this much buffered data and wait for it to drain below LOW_WATER. */
export const TRANSFER_HIGH_WATER = 8 * 1024 * 1024;
export const TRANSFER_LOW_WATER = 1024 * 1024;

export const DATA_CHANNEL_LABEL = 'file';

/**
 * JSON control messages on the DataChannel. Binary messages are file chunks.
 *
 * Flow: the viewer speaks first with `request` (resumeFrom 0 for a fresh download), the sender
 * answers with `meta` saying where its bytes start, streams chunks from there, then sends `done`.
 */
export const transferRequestSchema = z.object({
  type: z.literal('request'),
  /** Bytes the viewer already holds. Honoured only if `fingerprint` matches the sender's file. */
  resumeFrom: z.number().int().nonnegative().default(0),
  fingerprint: z.string().max(200).optional(),
});
export type TransferRequest = z.infer<typeof transferRequestSchema>;

export const transferMetaSchema = z.object({
  type: z.literal('meta'),
  name: z.string().max(200),
  size: z.number().int().nonnegative(),
  mime: z.string().max(100),
  /** Full type with codecs (e.g. video/webm;codecs=vp9,opus), needed for progressive playback. */
  codecMime: z.string().max(200).optional(),
  /** Identifies this exact file so a resumed download never splices two different files. */
  fingerprint: z.string().max(200),
  /** Byte offset the following chunks start at (non-zero when resuming). */
  offset: z.number().int().nonnegative().default(0),
  durationMs: z.number().nonnegative(),
  createdAt: z.number().int().nonnegative(),
  markers: z.array(markerSchema).max(1000).default([]),
  allowDownload: z.boolean().default(true),
});
export type TransferMeta = z.infer<typeof transferMetaSchema>;

export const transferControlSchema = z.discriminatedUnion('type', [
  transferRequestSchema,
  transferMetaSchema,
  z.object({ type: z.literal('done') }),
]);
export type TransferControl = z.infer<typeof transferControlSchema>;
