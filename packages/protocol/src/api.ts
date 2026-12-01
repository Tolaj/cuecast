import { z } from 'zod';
import { slugSchema } from './ids';

/** Largest thumbnail we store: a JPEG data URL used on the viewer page and in link previews. */
export const THUMBNAIL_MAX_BYTES = 40 * 1024;

const thumbnailSchema = z
  .string()
  .max(Math.ceil((THUMBNAIL_MAX_BYTES * 4) / 3) + 64)
  .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/, 'thumbnail must be a JPEG data URL');

const opaqueIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);

// ---------- Auth ----------

export const googleLoginSchema = z.object({ credential: z.string().min(20).max(8192) });

export const refreshBodySchema = z.object({ refreshToken: z.string().min(20).max(512) }).partial();

/** Returned to the extension, which can't use cookies. Web clients get cookies and `{ user }`. */
export const tokenResponseSchema = z.object({
  accessToken: z.string(),
  accessTokenExpiresAt: z.number(),
  refreshToken: z.string(),
  refreshTokenExpiresAt: z.number(),
});
export type TokenResponse = z.infer<typeof tokenResponseSchema>;

export const meSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
  createdAt: z.string(),
});
export type Me = z.infer<typeof meSchema>;

// ---------- Share links ----------

export const createLinkSchema = z.object({
  localRecordingId: opaqueIdSchema,
  senderDeviceId: opaqueIdSchema,
  title: z.string().trim().min(1).max(200),
  durationMs: z
    .number()
    .nonnegative()
    .max(24 * 3600 * 1000),
  sizeBytes: z.number().int().nonnegative(),
  mime: z.string().min(1).max(100),
  thumbnail: thumbnailSchema.optional(),
  allowDownload: z.boolean().default(true),
  keepSharing: z.boolean().default(true),
  expiresAt: z.string().datetime().nullable().optional(),
});
export type CreateLink = z.input<typeof createLinkSchema>;

export const updateLinkSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    allowDownload: z.boolean(),
    keepSharing: z.boolean(),
    expiresAt: z.string().datetime().nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type UpdateLink = z.infer<typeof updateLinkSchema>;

export const linkStatusSchema = z.enum(['active', 'revoked', 'expired']);

/**
 * `share` links are the ones people hand out. A `device` link is made when your own other device
 * asks for a video: only you can join it, and it never shows in the library or counts a view.
 */
export const linkKindSchema = z.enum(['share', 'device']);
export type LinkKind = z.infer<typeof linkKindSchema>;

/** A link as its owner sees it in the dashboard. */
export const linkSchema = z.object({
  slug: slugSchema,
  url: z.string(),
  title: z.string(),
  durationMs: z.number(),
  sizeBytes: z.number(),
  mime: z.string(),
  thumbnail: z.string().nullable(),
  localRecordingId: z.string(),
  senderDeviceId: z.string(),
  kind: linkKindSchema.default('share'),
  allowDownload: z.boolean(),
  keepSharing: z.boolean(),
  status: linkStatusSchema,
  online: z.boolean(),
  viewCount: z.number(),
  lastViewedAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Link = z.infer<typeof linkSchema>;

/** What anyone with the link may see, used to server-render the viewer page. */
export const publicLinkSchema = z.object({
  slug: slugSchema,
  title: z.string(),
  durationMs: z.number(),
  sizeBytes: z.number(),
  mime: z.string(),
  hasThumbnail: z.boolean(),
  allowDownload: z.boolean(),
  status: linkStatusSchema,
  expiresAt: z.string().nullable(),
  online: z.boolean(),
});
export type PublicLink = z.infer<typeof publicLinkSchema>;

export const apiErrorSchema = z.object({ error: z.string(), message: z.string() });
export type ApiError = z.infer<typeof apiErrorSchema>;

// ---------- Recording records ----------

/** A record is what the account knows about a recording. The video itself stays on the devices. */
export const holderKindSchema = z.enum(['web', 'extension']);
export type HolderKind = z.infer<typeof holderKindSchema>;

export const putRecordSchema = z.object({
  /** The device that holds the video, and what kind of device it is. */
  deviceId: opaqueIdSchema,
  kind: holderKindSchema,
  name: z.string().trim().min(1).max(200),
  createdAt: z.number().int().nonnegative(),
  durationMs: z
    .number()
    .nonnegative()
    .max(24 * 3600 * 1000),
  size: z.number().int().nonnegative(),
  mime: z.string().min(1).max(100),
  thumbnail: thumbnailSchema.optional(),
});
export type PutRecord = z.input<typeof putRecordSchema>;

export const renameRecordSchema = z.object({ name: z.string().trim().min(1).max(200) });

export const recordIdParamsSchema = z.object({ id: opaqueIdSchema });
export const recordDeviceQuerySchema = z.object({ deviceId: opaqueIdSchema });

export const recordSchema = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.number(),
  durationMs: z.number(),
  size: z.number(),
  mime: z.string(),
  thumbnail: z.string().nullable(),
  /** Devices that hold the video, and whether each checked in recently. */
  holders: z.array(z.object({ deviceId: z.string(), kind: holderKindSchema, online: z.boolean() })),
  /** Another device asked for this recording to be deleted: its holders do that when they sync. */
  deleteRequested: z.boolean(),
  updatedAt: z.string(),
});
export type RecordingRecord = z.infer<typeof recordSchema>;

/** A device asks to get a video: the answer names the link to join and who is sending. */
export const fetchRecordBodySchema = z.object({ deviceId: opaqueIdSchema });
export const fetchRecordResponseSchema = z.object({
  slug: slugSchema,
  senderDeviceId: z.string(),
  online: z.boolean(),
});
export type FetchRecordResponse = z.infer<typeof fetchRecordResponseSchema>;
