import {
  fetchRecordBodySchema,
  putRecordSchema,
  recordDeviceQuerySchema,
  recordIdParamsSchema,
  renameRecordSchema,
  type FetchRecordResponse,
  type RecordingRecord,
} from '@cuecast/protocol';
import type { FastifyInstance } from 'fastify';
import { createOrReuseLink, listRecords, putRecord, removeRecord, renameRecord } from '../db/repos';
import type { RecordingDoc } from '../db/mongo';
import { HttpError, limit, parse, requireUser, type Ctx } from '../http';
import { onlineDevices } from '../signaling/routes';

/** A device link is only for moving a video between your own devices, so it needn't last. */
const DEVICE_LINK_HOURS = 24;

function toRecord(r: RecordingDoc, online: Set<string>): RecordingRecord {
  return {
    id: r.recordingId,
    name: r.name,
    createdAt: r.createdAt,
    durationMs: r.durationMs,
    size: r.size,
    mime: r.mime,
    thumbnail: r.thumbnail ?? null,
    holders: r.holders.map((h) => ({ ...h, online: online.has(h.deviceId) })),
    deleteRequested: !!r.deleteRequested,
    updatedAt: r.updatedAt.toISOString(),
  };
}

const notFound = () => new HttpError(404, 'not-found', 'No such recording');

/**
 * What the account knows about each recording: its details and which devices hold the video. The
 * video itself never comes here. A device that wants one asks its holder directly (see `fetch`).
 */
export function recordingRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.get('/recordings', async (req) => {
    const ownerId = await requireUser(ctx, req);
    const [records, online] = await Promise.all([
      listRecords(ctx.m, ownerId),
      onlineDevices(ctx.m, ownerId),
    ]);
    return { recordings: records.map((r) => toRecord(r, online)) };
  });

  app.post('/recordings/:id', limit(ctx.env.RATE_LIMIT_LINKS_PER_MINUTE * 4), async (req) => {
    const ownerId = await requireUser(ctx, req);
    const { id } = parse(recordIdParamsSchema, req.params);
    const { deviceId, kind, ...input } = parse(putRecordSchema, req.body);
    const doc = await putRecord(ctx.m, ownerId, id, { deviceId, kind }, input);
    return toRecord(doc, await onlineDevices(ctx.m, ownerId));
  });

  app.patch('/recordings/:id', async (req) => {
    const ownerId = await requireUser(ctx, req);
    const { id } = parse(recordIdParamsSchema, req.params);
    const { name } = parse(renameRecordSchema, req.body);
    const doc = await renameRecord(ctx.m, ownerId, id, name);
    if (!doc) throw notFound();
    return toRecord(doc, await onlineDevices(ctx.m, ownerId));
  });

  app.delete('/recordings/:id', async (req, reply) => {
    const ownerId = await requireUser(ctx, req);
    const { id } = parse(recordIdParamsSchema, req.params);
    const { deviceId } = parse(recordDeviceQuerySchema, req.query);
    await removeRecord(ctx.m, ownerId, id, deviceId);
    return reply.status(204).send();
  });

  /** Another of the owner's devices wants this video: makes the private link it joins. */
  app.post(
    '/recordings/:id/fetch',
    limit(ctx.env.RATE_LIMIT_LINKS_PER_MINUTE),
    async (req): Promise<FetchRecordResponse> => {
      const ownerId = await requireUser(ctx, req);
      const { id } = parse(recordIdParamsSchema, req.params);
      const { deviceId } = parse(fetchRecordBodySchema, req.body);
      const record = await ctx.m.recordings
        .findOne({ ownerId, recordingId: id })
        .lean<RecordingDoc>();
      if (!record || record.deleteRequested) throw notFound();
      const online = await onlineDevices(ctx.m, ownerId);
      // Not a device that has it already; one that is online first.
      const from = record.holders.filter((h) => h.deviceId !== deviceId);
      const holder = from.find((h) => online.has(h.deviceId)) ?? from[0];
      if (!holder) throw new HttpError(409, 'no-holder', 'No other device holds this video');
      const { link } = await createOrReuseLink(ctx.m, {
        ownerId,
        kind: 'device',
        title: record.name,
        durationMs: record.durationMs,
        sizeBytes: record.size,
        mime: record.mime,
        localRecordingId: id,
        senderDeviceId: holder.deviceId,
        allowDownload: true,
        keepSharing: true,
        expiresAt: new Date(Date.now() + DEVICE_LINK_HOURS * 3600 * 1000),
      });
      return {
        slug: link.slug,
        senderDeviceId: holder.deviceId,
        online: online.has(holder.deviceId),
      };
    },
  );
}
