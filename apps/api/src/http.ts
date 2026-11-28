import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Types } from 'mongoose';
import type { z } from 'zod';
import { accessTokenFrom, parseObjectId } from './auth/session';
import type { GoogleVerifier } from './auth/google';
import type { TokenService } from './auth/tokens';
import type { Models } from './db/mongo';
import type { Env } from './env';
import type { PushSender } from './signaling/push';

export interface Ctx {
  env: Env;
  m: Models;
  tokens: TokenService;
  google: GoogleVerifier;
  push: PushSender;
  /** How often long-polls re-check the database. */
  pollIntervalMs: number;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Validates any external input with zod and turns failures into a 400 with the first issue. */
export function parse<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const r = schema.safeParse(value);
  if (!r.success) {
    const issue = r.error.issues[0];
    throw new HttpError(
      400,
      'bad-request',
      issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'Invalid request',
    );
  }
  return r.data;
}

export async function currentUserId(ctx: Ctx, req: FastifyRequest): Promise<Types.ObjectId | null> {
  const token = accessTokenFrom(req.headers, req.cookies);
  if (!token) return null;
  const claims = await ctx.tokens.verifyAccess(token);
  return claims ? parseObjectId(claims.userId) : null;
}

export async function requireUser(ctx: Ctx, req: FastifyRequest): Promise<Types.ObjectId> {
  const id = await currentUserId(ctx, req);
  if (!id) throw new HttpError(401, 'unauthenticated', 'Sign in to continue');
  return id;
}

export function sendError(reply: FastifyReply, err: HttpError): FastifyReply {
  return reply.status(err.status).send({ error: err.code, message: err.message });
}

/** Per-route rate limit (requests per minute per IP), on top of the global one. */
export const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });
