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
