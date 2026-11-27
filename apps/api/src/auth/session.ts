import type { FastifyReply, FastifyRequest } from 'fastify';
import { Types } from 'mongoose';
import type { TokenResponse } from '@cuecast/protocol';
import { createSession } from '../db/repos';
import type { Models } from '../db/mongo';
import type { Env } from '../env';
import {
  ACCESS_TTL_SECONDS,
  REFRESH_TTL_SECONDS,
  hashToken,
  newRefreshToken,
  type TokenService,
} from './tokens';

export const ACCESS_COOKIE = 'cc_at';
export const REFRESH_COOKIE = 'cc_rt';

/** Starts a session: a short-lived access JWT plus a rotating refresh token stored hashed. */
export async function issueTokens(
  m: Models,
  tokens: TokenService,
  userId: Types.ObjectId,
  userAgent: string | undefined,
  now = Date.now(),
): Promise<TokenResponse> {
  const access = await tokens.signAccess(userId.toHexString(), now);
  const refreshToken = newRefreshToken();
  const refreshTokenExpiresAt = now + REFRESH_TTL_SECONDS * 1000;
  await createSession(m, {
    userId,
    tokenHash: hashToken(refreshToken),
    userAgent: (userAgent ?? '').slice(0, 200),
    createdAt: new Date(now),
    expiresAt: new Date(refreshTokenExpiresAt),
  });
  return {
    accessToken: access.token,
    accessTokenExpiresAt: access.expiresAt,
    refreshToken,
    refreshTokenExpiresAt,
  };
}

export function cookieOptions(env: Env) {
  const base = {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax' as const,
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };
  return {
    // The WebSocket upgrade needs the access cookie, so it's scoped to the whole site.
    access: { ...base, path: '/', maxAge: ACCESS_TTL_SECONDS },
    // The refresh token only ever travels to the auth endpoints.
    refresh: { ...base, path: `${env.COOKIE_PATH_PREFIX}/auth`, maxAge: REFRESH_TTL_SECONDS },
  };
}

export function setAuthCookies(reply: FastifyReply, env: Env, t: TokenResponse): void {
  const o = cookieOptions(env);
  reply.setCookie(ACCESS_COOKIE, t.accessToken, o.access);
  reply.setCookie(REFRESH_COOKIE, t.refreshToken, o.refresh);
}

export function clearAuthCookies(reply: FastifyReply, env: Env): void {
  const o = cookieOptions(env);
  reply.clearCookie(ACCESS_COOKIE, { ...o.access, maxAge: undefined });
  reply.clearCookie(REFRESH_COOKIE, { ...o.refresh, maxAge: undefined });
}

/** `?client=extension` gets tokens in the body; browsers get httpOnly cookies. */
export const wantsTokenBody = (req: FastifyRequest): boolean =>
  (req.query as { client?: string } | undefined)?.client === 'extension';

/** Access token from the Authorization header (extension) or cookie (web). */
export function accessTokenFrom(
  headers: { authorization?: string | undefined },
  cookies: Record<string, string | undefined>,
): string | null {
  const auth = headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7).trim() || null;
  return cookies[ACCESS_COOKIE] ?? null;
}

export function parseObjectId(id: string): Types.ObjectId | null {
  return Types.ObjectId.isValid(id) && /^[0-9a-f]{24}$/i.test(id) ? new Types.ObjectId(id) : null;
}
