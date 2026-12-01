import { createHash, randomBytes } from 'node:crypto';
import {
  MAX_INBOX_SKIP,
  answerBodySchema,
  deliveredBodySchema,
  deviceIdSchema,
  joinBodySchema,
  offerBodySchema,
  presenceSchema,
  signalIdSchema,
  slugSchema,
  viewerCloseBodySchema,
  viewerKeySchema,
  waitQuerySchema,
  type AnswerWaitResponse,
  type JoinResponse,
  type PresenceResponse,
  type ViewerWaitResponse,
} from '@cuecast/protocol';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Types } from 'mongoose';
import { z } from 'zod';
import type { DeviceDoc, Models, SignalDoc } from '../db/mongo';
import { findLinkBySlug, linkStatus, recordView } from '../db/repos';
import { HttpError, currentUserId, limit, parse, requireUser, type Ctx } from '../http';

/** Senders repeat their presence call this often; a device counts as online a minute longer. */
export const HEARTBEAT_SECONDS = 300;
const ONLINE_WINDOW_MS = (HEARTBEAT_SECONDS + 60) * 1000;
/** Viewers still connecting or downloading. Older sessions don't hold a viewer slot. */
const ACTIVE_SESSION_MS = 30 * 60 * 1000;

export function isOnline(device: Pick<DeviceDoc, 'lastSeenAt'> | null | undefined): boolean {
  return !!device?.lastSeenAt && Date.now() - device.lastSeenAt.getTime() < ONLINE_WINDOW_MS;
}

/** Which of a user's devices are online, by device id. */
export async function onlineDevices(m: Models, ownerId: Types.ObjectId): Promise<Set<string>> {
  const devices = await m.devices
    .find({ ownerId }, { deviceId: 1, lastSeenAt: 1 })
    .lean<Pick<DeviceDoc, 'deviceId' | 'lastSeenAt'>[]>();
  return new Set(devices.filter(isOnline).map((d) => d.deviceId));
}

export async function isDeviceOnline(
  m: Models,
  ownerId: Types.ObjectId,
  deviceId: string,
): Promise<boolean> {
  return isOnline(await m.devices.findOne({ ownerId, deviceId }, { lastSeenAt: 1 }).lean());
}

/** The owner revoked, expired or deleted a link: anyone still connecting is told so. */
export async function closeSignals(
  m: Models,
  slug: string,
  reason: 'revoked' | 'expired' | 'not-found',
): Promise<void> {
  await m.signals.updateMany(
    { slug, state: { $ne: 'closed' } },
    { $set: { state: 'closed', reason, updatedAt: new Date() } },
  );
}

const newSecret = () => randomBytes(16).toString('base64url');
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Long-poll: checks until `check` returns something or `seconds` pass. Waiting costs a database
 * read per tick and no CPU in between, which is what makes this affordable on serverless.
 */
async function waitFor<T>(
  seconds: number,
  intervalMs: number,
  check: () => Promise<T | null>,
): Promise<T | null> {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    const found = await check();
    if (found !== null || Date.now() + intervalMs > deadline) return found;
    await sleep(intervalMs);
  }
}

/** Country from a CDN header (Vercel, Cloudflare, Fly), never from the IP. */
function countryFrom(req: FastifyRequest): string | undefined {
  for (const h of ['x-vercel-ip-country', 'cf-ipcountry', 'fly-client-country']) {
    const v = req.headers[h];
    const code = (Array.isArray(v) ? v[0] : v)?.toUpperCase();
    if (code && /^[A-Z]{2}$/.test(code) && code !== 'XX') return code;
  }
  return undefined;
}

const idParams = z.object({ id: signalIdSchema });
const inboxQuery = z.object({
  deviceId: deviceIdSchema,
  /** Links this device serves, comma-separated. Viewers of other links keep waiting. */
  slugs: z
    .string()
    .max(100 * 65)
    .transform((s) => s.split(',').filter(Boolean))
    .pipe(z.array(slugSchema).max(100)),
  /** Sessions the sender is already connecting, so the long-poll waits for someone new. */
  skip: z
    .string()
    .max(MAX_INBOX_SKIP * 65)
    .default('')
    .transform((s) => s.split(',').filter(Boolean))
    .pipe(z.array(signalIdSchema).max(MAX_INBOX_SKIP)),
  wait: waitQuerySchema,
});
const waitQuery = z.object({ wait: waitQuerySchema });
const viewerQuery = z.object({ key: viewerKeySchema, wait: waitQuerySchema });

const gone = () => new HttpError(404, 'not-found', 'No such session');

export function signalingRoutes(app: FastifyInstance, ctx: Ctx): void {
  const tick = ctx.pollIntervalMs;

  /** A signal owned by the signed-in sender. */
  async function ownSignal(req: FastifyRequest): Promise<SignalDoc> {
    const ownerId = await requireUser(ctx, req);
    const { id } = parse(idParams, req.params);
    const s = await ctx.m.signals.findOne({ _id: id, ownerId }).lean<SignalDoc>();
    if (!s) throw gone();
    return s;
  }

  // ---------- Sender ----------

  app.post('/signal/presence', async (req): Promise<PresenceResponse> => {
    const ownerId = await requireUser(ctx, req);
    const body = parse(presenceSchema, req.body);
    const now = new Date();
    const set: Record<string, unknown> = { updatedAt: now };
    const unset: Record<string, ''> = {};
    if (body.online) set.lastSeenAt = now;
    else unset.lastSeenAt = '';
    if (body.push) set.push = { endpoint: body.push.endpoint, keys: body.push.keys };
    else if (body.push === null) unset.push = '';
    await ctx.m.devices.updateOne(
      { ownerId, deviceId: body.deviceId },
      { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      { upsert: true },
    );
    return { pushKey: ctx.push.publicKey, heartbeatSeconds: HEARTBEAT_SECONDS };
  });

  app.get('/signal/inbox', async (req) => {
    const ownerId = await requireUser(ctx, req);
    const { deviceId, slugs, skip, wait } = parse(inboxQuery, req.query);
    // Polling the inbox is also proof of life.
    await ctx.m.devices.updateOne(
      { ownerId, deviceId },
      { $set: { lastSeenAt: new Date(), updatedAt: new Date() } },
      { upsert: true },
    );
    // Private links for the owner's other devices asking for a video come too, even before this
    // device has heard of them.
    const asked = await ctx.m.shareLinks
      .find({ ownerId, senderDeviceId: deviceId, kind: 'device' }, { slug: 1 })
      .lean<{ slug: string }[]>();
    const wanted = [...slugs, ...asked.map((l) => l.slug)];
    const sessions = await waitFor(wait, tick * 2, async () => {
      const found = await ctx.m.signals
        .find(
          { _id: { $nin: skip }, ownerId, deviceId, state: 'waiting', slug: { $in: wanted } },
          { _id: 1, slug: 1 },
        )
        .sort({ createdAt: 1 })
        .limit(20)
        .lean<Pick<SignalDoc, '_id' | 'slug'>[]>();
      return found.length ? found : null;
    });
    return { sessions: (sessions ?? []).map((s) => ({ id: s._id, slug: s.slug })) };
  });

  app.post('/signal/:id/offer', async (req, reply) => {
    const s = await ownSignal(req);
    const { sdp } = parse(offerBodySchema, req.body);
    if (sdp.type !== 'offer') throw new HttpError(400, 'bad-request', 'Expected an offer');
    const link = await findLinkBySlug(ctx.m, s.slug);
    const status = link ? linkStatus(link) : 'not-found';
    if (status !== 'active') {
      await closeSignals(ctx.m, s.slug, status);
      throw new HttpError(410, status, 'This link can no longer be shared');
    }
    const updated = await ctx.m.signals.updateOne(
      { _id: s._id, state: 'waiting' },
      { $set: { state: 'offered', offer: sdp, updatedAt: new Date() } },
    );
    if (!updated.modifiedCount) throw new HttpError(409, 'conflict', 'This viewer has moved on');
    return reply.status(204).send();
  });

  app.get('/signal/:id/answer', async (req): Promise<AnswerWaitResponse> => {
    const s = await ownSignal(req);
    const { wait } = parse(waitQuery, req.query);
    const found = await waitFor(wait, tick, async () => {
      const cur = await ctx.m.signals.findById(s._id, { state: 1, answer: 1 }).lean<SignalDoc>();
      return cur && cur.state !== 'offered' ? cur : null;
    });
    if (!found) return { state: 'waiting' };
    if (found.state === 'answered' && found.answer) {
      return { state: 'answered', answer: found.answer };
    }
    return { state: 'closed' };
  });

  app.post('/signal/:id/delivered', async (req, reply) => {
    const s = await ownSignal(req);
    const { bytes } = parse(deliveredBodySchema, req.body);
    // Counted once per viewer, however many times the sender reports it.
    const first = await ctx.m.signals.updateOne(
      { _id: s._id, delivered: { $ne: true } },
      { $set: { delivered: true, state: 'closed', updatedAt: new Date() } },
    );
    if (first.modifiedCount) {
      await recordView(ctx.m, s.slug, { bytes, completed: true, countryCode: s.countryCode });
    }
    return reply.status(204).send();
  });

  app.post('/signal/:id/close', async (req, reply) => {
    const s = await ownSignal(req);
    await ctx.m.signals.updateOne(
      { _id: s._id },
      { $set: { state: 'closed', updatedAt: new Date() } },
    );
    return reply.status(204).send();
  });

  // ---------- Viewer (no account needed) ----------

  app.post(
    '/signal/join',
    limit(ctx.env.JOIN_RATE_PER_MINUTE),
    async (req, reply): Promise<JoinResponse> => {
      const { slug } = parse(joinBodySchema, req.body);
      reply.header('cache-control', 'no-store');
      const link = await findLinkBySlug(ctx.m, slug);
      if (!link) return { ok: false, reason: 'not-found' };
      // A device link is for the owner's own devices: anyone else is told it isn't there.
      if (link.kind === 'device') {
        const user = await currentUserId(ctx, req);
        if (!user || !user.equals(link.ownerId)) return { ok: false, reason: 'not-found' };
      }
      const status = linkStatus(link);
      if (status !== 'active') return { ok: false, reason: status };

      const active = await ctx.m.signals.countDocuments({
        slug,
        state: { $ne: 'closed' },
        updatedAt: { $gt: new Date(Date.now() - ACTIVE_SESSION_MS) },
      });
      if (active >= ctx.env.MAX_VIEWERS_PER_LINK) return { ok: false, reason: 'full' };

      const id = newSecret();
      const key = newSecret();
      const now = new Date();
      const countryCode = countryFrom(req);
      await ctx.m.signals.create({
        _id: id,
        slug,
        ownerId: link.ownerId,
        deviceId: link.senderDeviceId,
        keyHash: hash(key),
        state: 'waiting',
        ...(countryCode ? { countryCode } : {}),
        createdAt: now,
        updatedAt: now,
      });

      const device = await ctx.m.devices
        .findOne({ ownerId: link.ownerId, deviceId: link.senderDeviceId })
        .lean<DeviceDoc>();
      if (device?.push) {
        // Wakes the sender. If its tab is closed, the notification invites the owner to open it.
        const result = await ctx.push.send(device.push, {
          type: 'viewer',
          slug,
          sessionId: id,
          title: link.title,
        });
        if (result === 'gone') {
          await ctx.m.devices.updateOne({ _id: device._id }, { $unset: { push: '' } });
        }
      }
      // A device that stands by for your other devices is online but isn't serving a link whose
      // sharing was turned off, so a viewer of that link should expect to wait.
      return { ok: true, sessionId: id, key, senderOnline: isOnline(device) && link.keepSharing };
    },
  );

  /** A signal the viewer holding `key` may use. */
  async function viewerSignal(id: string, key: string): Promise<SignalDoc> {
    const s = await ctx.m.signals.findOne({ _id: id, keyHash: hash(key) }).lean<SignalDoc>();
    if (!s) throw gone();
    return s;
  }

  app.get('/signal/:id', async (req, reply): Promise<ViewerWaitResponse> => {
    const { id } = parse(idParams, req.params);
    const { key, wait } = parse(viewerQuery, req.query);
    reply.header('cache-control', 'no-store');
    await viewerSignal(id, key);
    const found = await waitFor(wait, tick, async () => {
      const cur = await ctx.m.signals
        .findById(id, { state: 1, offer: 1, reason: 1 })
        .lean<SignalDoc>();
      return cur && cur.state !== 'waiting' ? cur : null;
    });
    if (!found) return { state: 'waiting' };
    if (found.state === 'offered' && found.offer) return { state: 'offered', offer: found.offer };
    return { state: 'closed', ...(found.reason ? { reason: found.reason } : {}) };
  });

  app.post('/signal/:id/answer', async (req, reply) => {
    const { id } = parse(idParams, req.params);
    const { key, sdp } = parse(answerBodySchema, req.body);
    if (sdp.type !== 'answer') throw new HttpError(400, 'bad-request', 'Expected an answer');
    await viewerSignal(id, key);
    const updated = await ctx.m.signals.updateOne(
      { _id: id, state: 'offered' },
      { $set: { state: 'answered', answer: sdp, updatedAt: new Date() } },
    );
    if (!updated.modifiedCount) throw new HttpError(409, 'conflict', 'No offer to answer');
    return reply.status(204).send();
  });

  app.post('/signal/:id/leave', async (req, reply) => {
    const { id } = parse(idParams, req.params);
    const { key } = parse(viewerCloseBodySchema, req.body);
    await viewerSignal(id, key);
    await ctx.m.signals.updateOne(
      { _id: id },
      { $set: { state: 'closed', updatedAt: new Date() } },
    );
    return reply.status(204).send();
  });
}
