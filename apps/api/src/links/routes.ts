import {
  createLinkSchema,
  slugSchema,
  updateLinkSchema,
  type Link,
  type PublicLink,
} from '@cuecast/protocol';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  createOrReuseLink,
  deleteLink,
  findLinkBySlug,
  linkStatus,
  listLinks,
  revokeLink,
  updateLink,
} from '../db/repos';
import type { ShareLinkDoc } from '../db/mongo';
import { HttpError, limit, parse, requireUser, type Ctx } from '../http';
import { closeSignals, isDeviceOnline, onlineDevices } from '../signaling/routes';

const slugParams = z.object({ slug: slugSchema });

export function linkUrl(ctx: Ctx, slug: string): string {
  return `${ctx.env.WEB_ORIGIN.replace(/\/$/, '')}/v/${slug}`;
}

/** `online`: the device sharing this link checked in recently. */
function toLink(ctx: Ctx, l: ShareLinkDoc, online: boolean): Link {
  return {
    slug: l.slug,
    url: linkUrl(ctx, l.slug),
    title: l.title,
    durationMs: l.durationMs,
    sizeBytes: l.sizeBytes,
    mime: l.mime,
    thumbnail: l.thumbnail ?? null,
    localRecordingId: l.localRecordingId,
    senderDeviceId: l.senderDeviceId,
    kind: l.kind ?? 'share',
    allowDownload: l.allowDownload,
    keepSharing: l.keepSharing,
    status: linkStatus(l),
    online: online && l.keepSharing && linkStatus(l) === 'active',
    viewCount: l.viewCount,
    lastViewedAt: l.lastViewedAt?.toISOString() ?? null,
    expiresAt: l.expiresAt?.toISOString() ?? null,
    revokedAt: l.revokedAt?.toISOString() ?? null,
    createdAt: l.createdAt.toISOString(),
    updatedAt: l.updatedAt.toISOString(),
  };
}

const notFound = () => new HttpError(404, 'not-found', 'No such link');

export function linkRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.post('/links', limit(ctx.env.RATE_LIMIT_LINKS_PER_MINUTE), async (req, reply) => {
    const ownerId = await requireUser(ctx, req);
    const body = parse(createLinkSchema, req.body);
    const { link, created } = await createOrReuseLink(ctx.m, {
      ownerId,
      title: body.title,
      durationMs: body.durationMs,
      sizeBytes: body.sizeBytes,
      mime: body.mime,
      thumbnail: body.thumbnail,
      localRecordingId: body.localRecordingId,
      senderDeviceId: body.senderDeviceId,
      allowDownload: body.allowDownload,
      keepSharing: body.keepSharing,
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : undefined,
    });
    const online = await isDeviceOnline(ctx.m, ownerId, link.senderDeviceId);
    return reply
      .status(created ? 201 : 200)
      .send({ slug: link.slug, url: linkUrl(ctx, link.slug), link: toLink(ctx, link, online) });
  });

  app.get('/links', async (req) => {
    const ownerId = await requireUser(ctx, req);
    const [links, online] = await Promise.all([
      listLinks(ctx.m, ownerId),
      onlineDevices(ctx.m, ownerId),
    ]);
    return { links: links.map((l) => toLink(ctx, l, online.has(l.senderDeviceId))) };
  });

  app.patch('/links/:slug', async (req) => {
    const ownerId = await requireUser(ctx, req);
    const { slug } = parse(slugParams, req.params);
    const body = parse(updateLinkSchema, req.body);
    const link = await updateLink(ctx.m, ownerId, slug, {
      ...body,
      expiresAt:
        body.expiresAt === undefined
          ? undefined
          : body.expiresAt === null
            ? null
            : new Date(body.expiresAt),
    });
    if (!link) throw notFound();
    if (linkStatus(link) === 'expired') await closeSignals(ctx.m, slug, 'expired');
    return toLink(ctx, link, await isDeviceOnline(ctx.m, ownerId, link.senderDeviceId));
  });

  app.post('/links/:slug/revoke', async (req) => {
    const ownerId = await requireUser(ctx, req);
    const { slug } = parse(slugParams, req.params);
    const link = await revokeLink(ctx.m, ownerId, slug);
    if (!link) throw notFound();
    await closeSignals(ctx.m, slug, 'revoked');
    return toLink(ctx, link, false);
  });

  app.delete('/links/:slug', async (req, reply) => {
    const ownerId = await requireUser(ctx, req);
    const { slug } = parse(slugParams, req.params);
    if (!(await deleteLink(ctx.m, ownerId, slug))) throw notFound();
    await closeSignals(ctx.m, slug, 'not-found');
    return reply.status(204).send();
  });

  // Public: what the viewer page needs to render before connecting. No owner or device details.
  app.get('/links/:slug/public', async (req, reply) => {
    const { slug } = parse(slugParams, req.params);
    const l = await findLinkBySlug(ctx.m, slug);
    if (!l || l.kind === 'device') throw notFound();
    const status = linkStatus(l);
    const body: PublicLink = {
      slug: l.slug,
      title: status === 'active' ? l.title : '',
      durationMs: status === 'active' ? l.durationMs : 0,
      sizeBytes: status === 'active' ? l.sizeBytes : 0,
      mime: l.mime,
      hasThumbnail: status === 'active' && !!l.thumbnail,
      allowDownload: l.allowDownload,
      status,
      expiresAt: l.expiresAt?.toISOString() ?? null,
      online:
        status === 'active' &&
        l.keepSharing &&
        (await isDeviceOnline(ctx.m, l.ownerId, l.senderDeviceId)),
    };
    reply.header('cache-control', 'no-store');
    return body;
  });

  // Serves the stored thumbnail as an image for Open Graph previews. Gone once revoked or expired.
  app.get('/links/:slug/thumbnail.jpg', async (req, reply) => {
    const { slug } = parse(slugParams, req.params);
    const l = await findLinkBySlug(ctx.m, slug);
    if (!l?.thumbnail || l.kind === 'device' || linkStatus(l) !== 'active') throw notFound();
    const b64 = l.thumbnail.slice(l.thumbnail.indexOf(',') + 1);
    return reply
      .header('content-type', 'image/jpeg')
      .header('cache-control', 'public, max-age=300')
      .send(Buffer.from(b64, 'base64'));
  });
}
