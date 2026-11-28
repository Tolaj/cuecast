import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';
import { loadEnv } from './env';

export { buildApp } from './app';
export { loadEnv, type Env } from './env';

/**
 * The API runs inside the web app: a Next.js route at /api/[...path] hands every request to
 * Fastify via inject(), so it deploys as ordinary serverless functions (no long-running server).
 * One Fastify instance and one MongoDB connection are reused for as long as the function stays warm.
 */
let instance: Promise<FastifyInstance> | null = null;

/** Production means a Vercel production deployment; everything else gets development rules. */
function apiEnv() {
  const mode =
    process.env.VERCEL_ENV === 'production'
      ? 'production'
      : (process.env.CUECAST_API_ENV ?? 'development');
  return loadEnv({ ...process.env, NODE_ENV: mode });
}

function api(): Promise<FastifyInstance> {
  instance ??= buildApp(apiEnv())
    .then(async ({ app }) => {
      await app.ready();
      return app;
    })
    .catch((err: unknown) => {
      // Don't cache a failed start (Atlas unreachable, bad env): the next request tries again.
      instance = null;
      throw err;
    });
  return instance;
}

const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'content-length']);

/** Handles a Fetch API request whose path, below /api, is `path` (e.g. "/links"). */
export async function handleApiRequest(req: Request, path: string): Promise<Response> {
  const app = await api();
  const url = new URL(req.url);
  const headers: Record<string, string> = {};
  req.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key)) headers[key] = value;
  });
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const payload = hasBody ? Buffer.from(await req.arrayBuffer()) : undefined;
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();

  const res = await app.inject({
    method: req.method as 'GET',
    url: path + url.search,
    headers,
    ...(payload?.length ? { payload } : {}),
    // Rate limits key on this. Vercel sets x-forwarded-for to the client's address.
    remoteAddress: forwarded || '127.0.0.1',
  });

  const out = new Headers();
  for (const [key, value] of Object.entries(res.headers)) {
    if (value === undefined || HOP_BY_HOP.has(key)) continue;
    for (const v of Array.isArray(value) ? value : [value]) out.append(key, String(v));
  }
  const body =
    res.statusCode === 204 || req.method === 'HEAD' ? null : new Uint8Array(res.rawPayload);
  return new Response(body, { status: res.statusCode, headers: out });
}

/** Server-side call from the web app itself (e.g. the viewer page's metadata). */
export async function apiGet<T>(path: string): Promise<{ status: number; body: T | null }> {
  const app = await api();
  const res = await app.inject({ method: 'GET', url: path });
  return {
    status: res.statusCode,
    body: res.statusCode < 300 ? (res.json() as T) : null,
  };
}
