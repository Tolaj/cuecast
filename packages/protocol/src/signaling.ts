import { z } from 'zod';
import { slugSchema, viewerIdSchema } from './ids';

/** Hard cap the API applies to every WebSocket frame. */
export const WS_MAX_PAYLOAD = 64 * 1024;

// ---------- WebRTC payloads relayed verbatim between peers ----------

export const sdpSchema = z.object({
  type: z.enum(['offer', 'answer', 'pranswer', 'rollback']),
  sdp: z.string().max(60_000).optional(),
});

export const iceCandidateSchema = z.object({
  candidate: z.string().max(2_000).optional(),
  sdpMid: z.string().max(64).nullable().optional(),
  sdpMLineIndex: z.number().int().nullable().optional(),
  usernameFragment: z.string().max(256).nullable().optional(),
});

export const signalDataSchema = z.union([
  z.object({ sdp: sdpSchema }),
  z.object({ candidate: iceCandidateSchema }),
]);
export type SignalData = z.infer<typeof signalDataSchema>;

// ---------- Client -> server ----------

/**
 * Phase 1 only: ownership is proven Beam-style. The sender keeps a secret and the slug is a hash of it,
 * so holding a link lets you watch but not impersonate the sender. Phase 2 replaces this with
 * authenticated `{ slugs }` hosting.
 */
export const hostSecretSchema = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/);

export const hostMsg = z.object({
  type: z.literal('host'),
  secrets: z.array(hostSecretSchema).min(1).max(100),
});

export const unhostMsg = z.object({
  type: z.literal('unhost'),
  slugs: z.array(slugSchema).min(1).max(100),
});

export const joinMsg = z.object({
  type: z.literal('join'),
  slug: slugSchema,
});

/** Sender -> one viewer of one of its links. */
export const hostSignalMsg = z.object({
  type: z.literal('signal'),
  to: viewerIdSchema,
  data: signalDataSchema,
});

/** Viewer -> the sender of the link it joined. */
export const viewerSignalMsg = z.object({
  type: z.literal('signal'),
  data: signalDataSchema,
});

export const deliveredMsg = z.object({
  type: z.literal('delivered'),
  slug: slugSchema,
  viewerId: viewerIdSchema,
  bytes: z.number().int().nonnegative(),
});

/**
 * `signal` has two shapes depending on role, so the union is checked in order:
 * a message with `to` is the sender's form, one without is the viewer's.
 */
export const clientMessageSchema = z.union([
  hostMsg,
  unhostMsg,
  joinMsg,
  hostSignalMsg,
  viewerSignalMsg,
  deliveredMsg,
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

// ---------- Server -> client ----------

export const joinRefusal = z.enum(['offline', 'revoked', 'expired', 'full', 'not-found']);
export type JoinRefusal = z.infer<typeof joinRefusal>;

export const serverMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hosted'), slugs: z.array(slugSchema) }),
  z.object({ type: z.literal('unhosted'), slugs: z.array(slugSchema) }),
  /** Another connection took over hosting this link (newest sender wins). */
  z.object({ type: z.literal('taken-over'), slug: slugSchema }),
  z.object({ type: z.literal('viewer-joined'), slug: slugSchema, viewerId: viewerIdSchema }),
  z.object({ type: z.literal('viewer-left'), slug: slugSchema, viewerId: viewerIdSchema }),
  z.object({ type: z.literal('joined'), viewerId: viewerIdSchema }),
  z.object({ type: z.literal('refused'), reason: joinRefusal }),
  z.object({ type: z.literal('host-left') }),
  z.object({
    type: z.literal('signal'),
    /** `host` when relayed to a viewer, otherwise the viewer's id. */
    from: z.string().min(1).max(64),
    slug: slugSchema.optional(),
    data: signalDataSchema,
  }),
  z.object({
    type: z.literal('error'),
    code: z.enum(['bad-message', 'not-host', 'not-viewer', 'rate-limited', 'internal']),
    message: z.string().max(500),
  }),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;

// ---------- Helpers ----------

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

function parseJson<T>(schema: z.ZodType<T>, raw: string): ParseResult<T> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'invalid JSON' };
  }
  const result = schema.safeParse(json);
  return result.success
    ? { ok: true, value: result.data }
    : { ok: false, error: result.error.issues[0]?.message ?? 'invalid message' };
}

export const parseClientMessage = (raw: string) => parseJson(clientMessageSchema, raw);
export const parseServerMessage = (raw: string) => parseJson(serverMessageSchema, raw);
