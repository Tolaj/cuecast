import { z } from 'zod';
import { slugSchema } from './ids';

/**
 * Signaling over plain HTTP, so it runs on serverless hosts (Vercel) without WebSockets.
 *
 *   viewer  POST /signal/join            -> a session; the server wakes the sender with a push
 *   sender  GET  /signal/inbox?wait=     -> waiting sessions (after a push, or long-polled as fallback),
 *                                           leaving out any listed in `skip`
 *   sender  POST /signal/:id/offer       -> one SDP offer with every ICE candidate already in it
 *   viewer  GET  /signal/:id?key&wait=   -> waits for that offer
 *   viewer  POST /signal/:id/answer      -> one SDP answer, also with all candidates
 *   sender  GET  /signal/:id/answer?wait -> waits for that answer, then the browsers connect directly
 *
 * Gathering all candidates before sending (no trickle ICE) keeps each viewer to about five requests.
 */

export const sdpSchema = z.object({
  type: z.enum(['offer', 'answer']),
  sdp: z.string().min(1).max(60_000),
});
export type Sdp = z.infer<typeof sdpSchema>;

export const signalIdSchema = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);
export const viewerKeySchema = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);
export const deviceIdSchema = z.string().min(1).max(64);

/** Why a viewer can't join a link. */
export const joinRefusal = z.enum(['revoked', 'expired', 'full', 'not-found']);
export type JoinRefusal = z.infer<typeof joinRefusal>;

/** Why a link can't be served from this device any more. */
export const hostRefusal = z.enum(['not-found', 'not-owner', 'revoked', 'expired']);
export type HostRefusal = z.infer<typeof hostRefusal>;

/** Longest a long-poll request waits on the server, in seconds. */
export const MAX_WAIT_SECONDS = 25;
export const waitQuerySchema = z.coerce.number().int().min(0).max(MAX_WAIT_SECONDS).default(0);

// ---------- Sender ----------

/** The browser push subscription, as PushSubscription.toJSON() returns it. */
export const pushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(2000),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
});
export type PushSubscriptionJson = z.infer<typeof pushSubscriptionSchema>;

/**
 * The sender says it's (still) able to serve links from this device. With a push subscription the
 * server wakes it when a viewer arrives; without one it long-polls the inbox instead.
 */
export const presenceSchema = z.object({
  deviceId: deviceIdSchema,
  online: z.boolean(),
  push: pushSubscriptionSchema.nullable().optional(),
});
export type Presence = z.infer<typeof presenceSchema>;

export const presenceResponseSchema = z.object({
  /** VAPID public key, or null when the server can't send pushes. */
  pushKey: z.string().nullable(),
  /** How often to repeat the presence call so the sender keeps showing as online. */
  heartbeatSeconds: z.number().int().positive(),
});
export type PresenceResponse = z.infer<typeof presenceResponseSchema>;

export const inboxSessionSchema = z.object({ id: signalIdSchema, slug: slugSchema });
export type InboxSession = z.infer<typeof inboxSessionSchema>;

/** The most sessions a sender can ask the inbox to leave out. */
export const MAX_INBOX_SKIP = 20;

export const inboxResponseSchema = z.object({ sessions: z.array(inboxSessionSchema) });

export const offerBodySchema = z.object({ sdp: sdpSchema });

export const answerWaitResponseSchema = z.object({
  state: z.enum(['waiting', 'answered', 'closed']),
  answer: sdpSchema.optional(),
});
export type AnswerWaitResponse = z.infer<typeof answerWaitResponseSchema>;

export const deliveredBodySchema = z.object({ bytes: z.number().int().nonnegative() });

/** What a push to the sender carries. */
export const pushPayloadSchema = z.object({
  type: z.literal('viewer'),
  slug: slugSchema,
  sessionId: signalIdSchema,
  title: z.string().max(200),
});
export type PushPayload = z.infer<typeof pushPayloadSchema>;

// ---------- Viewer ----------

export const joinBodySchema = z.object({ slug: slugSchema });

export const joinResponseSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    sessionId: signalIdSchema,
    key: viewerKeySchema,
    /** The sender's device checked in recently. If not, expect to wait. */
    senderOnline: z.boolean(),
  }),
  z.object({ ok: z.literal(false), reason: joinRefusal }),
]);
export type JoinResponse = z.infer<typeof joinResponseSchema>;

export const viewerWaitResponseSchema = z.object({
  state: z.enum(['waiting', 'offered', 'closed']),
  offer: sdpSchema.optional(),
  /** Set when closed: the link was revoked or removed while we waited. */
  reason: joinRefusal.optional(),
});
export type ViewerWaitResponse = z.infer<typeof viewerWaitResponseSchema>;

export const answerBodySchema = z.object({ key: viewerKeySchema, sdp: sdpSchema });
export const viewerCloseBodySchema = z.object({ key: viewerKeySchema });
