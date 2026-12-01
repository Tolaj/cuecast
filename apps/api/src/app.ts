import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import type { RtcConfig } from '@cuecast/protocol';
import { GoogleIdTokenVerifier, type GoogleVerifier } from './auth/google';
import { authRoutes } from './auth/routes';
import { TokenService } from './auth/tokens';
import { connectDatabase, type Database } from './db/mongo';
import type { Env } from './env';
import { HttpError, limit, sendError, type Ctx } from './http';
import { linkRoutes } from './links/routes';
import { recordingRoutes } from './recordings/routes';
import { IceServerProvider } from './rtc/ice';
import { createPushSender, type PushSender } from './signaling/push';
import { signalingRoutes } from './signaling/routes';

export interface App {
  app: FastifyInstance;
  db: Database;
}

export interface Deps {
  db?: Database;
  google?: GoogleVerifier;
  push?: PushSender;
  /** Long-poll re-check interval. Tests shorten it. */
  pollIntervalMs?: number;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function buildApp(env: Env, deps: Deps = {}): Promise<App> {
  const db = deps.db ?? (await connectDatabase(env.MONGODB_URL, env.MONGODB_DB));
  const app = Fastify({
    // Warnings and errors only: request logs come from the host (Vercel) already.
    logger: env.NODE_ENV === 'test' ? false : { level: 'warn' },
    trustProxy: env.NODE_ENV === 'production',
    bodyLimit: 256 * 1024,
  });

  // Bodyless POSTs (refresh, logout, revoke) often still send a JSON content type. Treat an empty
  // body as {} instead of failing with 400.
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8');
    if (!text.trim()) return done(null, {});
    try {
      done(null, JSON.parse(text));
    } catch {
      done(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }), undefined);
    }
  });

  await app.register(cookie);
  // In-memory counters keyed by IP; IPs are never stored or logged.
  await app.register(rateLimit, {
    global: true,
    max: env.RATE_LIMIT_PER_MINUTE,
    timeWindow: '1 minute',
    errorResponseBuilder: (_req, ctx) =>
      new HttpError(429, 'rate-limited', `Too many requests. Try again in ${ctx.after}.`),
  });
  await app.register(cors, { origin: env.ALLOWED_ORIGINS, credentials: true });

  const allowed = new Set(env.ALLOWED_ORIGINS);
  // CSRF: cookies are SameSite=Lax, and on top of that any state-changing request that carries an
  // Origin must come from our own web app or extension.
  app.addHook('onRequest', async (req, reply) => {
    if (SAFE_METHODS.has(req.method)) return;
    const origin = req.headers.origin;
    if (origin && !allowed.has(origin)) {
      return reply.status(403).send({ error: 'forbidden-origin', message: 'Origin not allowed' });
    }
  });

  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return sendError(reply, err);
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.status(status).send({ error: 'bad-request', message: (err as Error).message });
    }
    req.log.error({ err }, 'request failed');
    return reply.status(500).send({ error: 'internal', message: 'Something went wrong' });
  });

  const tokens = new TokenService(env.JWT_SECRET);
  const ctx: Ctx = {
    env,
    m: db.m,
    tokens,
    google: deps.google ?? new GoogleIdTokenVerifier(env.GOOGLE_CLIENT_IDS),
    push:
      deps.push ??
      createPushSender(
        {
          publicKey: env.VAPID_PUBLIC_KEY,
          privateKey: env.VAPID_PRIVATE_KEY,
          // Push services want an https: or mailto: contact; local http origins don't qualify.
          subject:
            env.VAPID_SUBJECT ??
            (env.WEB_ORIGIN.startsWith('https:')
              ? env.WEB_ORIGIN
              : 'mailto:push@localhost.invalid'),
        },
        app.log,
      ),
    pollIntervalMs: deps.pollIntervalMs ?? 750,
  };

  app.get('/health', { config: { rateLimit: false } }, async () => ({ ok: true }));

  // Mints short-lived TURN credentials when Cloudflare is configured, so it gets a tight limit.
  const ice = new IceServerProvider(env, app.log);
  app.get(
    '/rtc-config',
    limit(env.RATE_LIMIT_RTC_PER_MINUTE),
    async (_req, reply): Promise<RtcConfig> => {
      reply.header('cache-control', 'no-store');
      return ice.get();
    },
  );

  authRoutes(app, ctx);
  linkRoutes(app, ctx);
  recordingRoutes(app, ctx);
  signalingRoutes(app, ctx);

  // Production bundles replace CUECAST_STRIP_TEST_AUTH with "1", so this branch and the module it
  // imports are removed at build time. In dev and tests it still needs AUTH_TEST_LOGIN=1.
  if (
    process.env.CUECAST_STRIP_TEST_AUTH !== '1' &&
    env.AUTH_TEST_LOGIN &&
    env.NODE_ENV !== 'production'
  ) {
    const { testLoginRoutes } = await import('./auth/test-login');
    testLoginRoutes(app, ctx);
    app.log.warn(
      'AUTH_TEST_LOGIN is on: /auth/test-login accepts any email. Never enable this in production.',
    );
  }

  app.addHook('onClose', async () => {
    if (!deps.db) await db.close();
  });

  return { app, db };
}
