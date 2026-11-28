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

const slugParams = z.object({ slug: slugSchema });

export function linkUrl(ctx: Ctx, slug: string): string {
  return `${ctx.env.WEB_ORIGIN.replace(/\/$/, '')}/v/${slug}`;
}

function toLink(ctx: Ctx, l: ShareLinkDoc): Link {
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
    allowDownload: l.allowDownload,
    keepSharing: l.keepSharing,
    status: linkStatus(l),
    online: ctx.hub().isOnline(l.slug),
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
    return reply
      .status(created ? 201 : 200)
      .send({ slug: link.slug, url: linkUrl(ctx, link.slug), link: toLink(ctx, link) });
  });

  app.get('/links', async (req) => {
    const ownerId = await requireUser(ctx, req);
    const links = await listLinks(ctx.m, ownerId);
    return { links: links.map((l) => toLink(ctx, l)) };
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
    if (linkStatus(link) === 'expired') ctx.hub().closeLink(slug, 'expired');
    return toLink(ctx, link);
  });

  app.post('/links/:slug/revoke', async (req) => {
    const ownerId = await requireUser(ctx, req);
    const { slug } = parse(slugParams, req.params);
    const link = await revokeLink(ctx.m, ownerId, slug);
    if (!link) throw notFound();
    ctx.hub().closeLink(slug, 'revoked');
    return toLink(ctx, link);
  });

  app.delete('/links/:slug', async (req, reply) => {
    const ownerId = await requireUser(ctx, req);
    const { slug } = parse(slugParams, req.params);
    if (!(await deleteLink(ctx.m, ownerId, slug))) throw notFound();
    ctx.hub().closeLink(slug, 'not-found');
    return reply.status(204).send();
  });

  // Public: what the viewer page needs to render before connecting. No owner or device details.
  app.get('/links/:slug/public', async (req, reply) => {
    const { slug } = parse(slugParams, req.params);
    const l = await findLinkBySlug(ctx.m, slug);
    if (!l) throw notFound();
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
      online: status === 'active' && ctx.hub().isOnline(l.slug),
    };
    reply.header('cache-control', 'no-store');
    return body;
  });

  // Serves the stored thumbnail as an image for Open Graph previews. Gone once revoked or expired.
  app.get('/links/:slug/thumbnail.jpg', async (req, reply) => {
    const { slug } = parse(slugParams, req.params);
    const l = await findLinkBySlug(ctx.m, slug);
    if (!l?.thumbnail || linkStatus(l) !== 'active') throw notFound();
    const b64 = l.thumbnail.slice(l.thumbnail.indexOf(',') + 1);
    return reply
      .header('content-type', 'image/jpeg')
      .header('cache-control', 'public, max-age=300')
      .send(Buffer.from(b64, 'base64'));
  });
}
