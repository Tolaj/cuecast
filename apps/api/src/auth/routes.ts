import { googleLoginSchema, refreshBodySchema, type Me } from '@cuecast/protocol';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Types } from 'mongoose';
import {
  consumeSession,
  deleteSessionByHash,
  deleteUserCascade,
  findUser,
  upsertGoogleUser,
  type GoogleProfile,
} from '../db/repos';
import type { UserDoc } from '../db/mongo';
import { HttpError, limit, parse, requireUser, type Ctx } from '../http';
import {
  REFRESH_COOKIE,
  clearAuthCookies,
  issueTokens,
  setAuthCookies,
  wantsTokenBody,
} from './session';
import { hashToken } from './tokens';

export function toMe(u: UserDoc): Me {
  return {
    id: u._id.toHexString(),
    email: u.email,
    name: u.name,
    avatarUrl: u.avatarUrl,
    createdAt: u.createdAt.toISOString(),
  };
}

/** Shared by Google sign-in and the test-only login. */
export async function completeLogin(
  ctx: Ctx,
  req: FastifyRequest,
  reply: FastifyReply,
  profile: GoogleProfile,
) {
  const user = await upsertGoogleUser(ctx.m, profile);
  return respondWithSession(ctx, req, reply, user._id, user);
}

async function respondWithSession(
  ctx: Ctx,
  req: FastifyRequest,
  reply: FastifyReply,
  userId: Types.ObjectId,
  user: UserDoc,
) {
  const tokens = await issueTokens(ctx.m, ctx.tokens, userId, req.headers['user-agent']);
  if (wantsTokenBody(req)) return { user: toMe(user), ...tokens };
  setAuthCookies(reply, ctx.env, tokens);
  return { user: toMe(user) };
}

function refreshTokenFrom(req: FastifyRequest): string | undefined {
  const body = parse(refreshBodySchema, req.body ?? {});
  return body.refreshToken ?? req.cookies[REFRESH_COOKIE];
}

export function authRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.post('/auth/google', limit(ctx.env.RATE_LIMIT_AUTH_PER_MINUTE), async (req, reply) => {
    const { credential } = parse(googleLoginSchema, req.body);
    let profile: GoogleProfile;
    try {
      profile = await ctx.google.verify(credential);
    } catch (e) {
      req.log.info({ err: (e as Error).message }, 'google token rejected');
      throw new HttpError(401, 'invalid-credential', 'Google sign-in failed. Try again.');
    }
    return completeLogin(ctx, req, reply, profile);
  });

  // Rotation: the old refresh token is consumed atomically and a new pair is issued.
  app.post('/auth/refresh', limit(ctx.env.RATE_LIMIT_AUTH_PER_MINUTE), async (req, reply) => {
    const token = refreshTokenFrom(req);
    const session = token ? await consumeSession(ctx.m, hashToken(token)) : null;
    const user = session ? await findUser(ctx.m, session.userId) : null;
    if (!session || !user) {
      clearAuthCookies(reply, ctx.env);
      throw new HttpError(401, 'session-expired', 'Your session ended. Sign in again.');
    }
    return respondWithSession(ctx, req, reply, user._id, user);
  });

  app.post('/auth/logout', limit(ctx.env.RATE_LIMIT_AUTH_PER_MINUTE), async (req, reply) => {
    const token = refreshTokenFrom(req);
    if (token) await deleteSessionByHash(ctx.m, hashToken(token));
    clearAuthCookies(reply, ctx.env);
    return reply.status(204).send();
  });

  app.get('/me', async (req) => {
    const id = await requireUser(ctx, req);
    const user = await findUser(ctx.m, id);
    if (!user) throw new HttpError(401, 'unauthenticated', 'Sign in to continue');
    return toMe(user);
  });

  app.delete('/me', async (req, reply) => {
    const id = await requireUser(ctx, req);
    // Signaling records go with the user, so viewers still connecting see "not found".
    await deleteUserCascade(ctx.m, id);
    clearAuthCookies(reply, ctx.env);
    return reply.status(204).send();
  });
}
