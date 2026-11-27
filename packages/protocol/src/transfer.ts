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

/** JSON control messages on the DataChannel. Binary messages are file chunks. */
export const transferMetaSchema = z.object({
  type: z.literal('meta'),
  name: z.string().max(200),
  size: z.number().int().nonnegative(),
  mime: z.string().max(100),
  durationMs: z.number().nonnegative(),
  createdAt: z.number().int().nonnegative(),
  markers: z.array(markerSchema).max(1000).default([]),
  allowDownload: z.boolean().default(true),
});
export type TransferMeta = z.infer<typeof transferMetaSchema>;

export const transferControlSchema = z.discriminatedUnion('type', [
  transferMetaSchema,
  z.object({ type: z.literal('done') }),
]);
export type TransferControl = z.infer<typeof transferControlSchema>;
