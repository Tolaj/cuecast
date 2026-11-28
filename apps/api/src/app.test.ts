import type { AddressInfo } from 'node:net';
import type { ServerMessage } from '@cuecast/protocol';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildApp, type App } from './app';
import type { GoogleVerifier } from './auth/google';
import { connectDatabase, type Database } from './db/mongo';
import { loadEnv } from './env';

const ORIGIN = 'http://localhost:3000';
const JSON_HEADERS = { 'content-type': 'application/json', origin: ORIGIN };
const THUMB =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';

/** Accepts "valid:<sub>:<email>" so tests control who signs in without calling Google. */
const fakeGoogle: GoogleVerifier = {
  async verify(token) {
    const [kind, sub, email] = token.split(':');
    if (kind !== 'valid' || !sub || !email) throw new Error('bad token');
    return { sub, email, name: `User ${sub}`, picture: null };
  },
};

let mongod: MongoMemoryServer;
let db: Database;
let ctx: App;
let wsBase: string;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  db = await connectDatabase(mongod.getUri(), 'cuecast-app-test');
  const env = loadEnv({
    NODE_ENV: 'test',
    WEB_ORIGIN: ORIGIN,
    JWT_SECRET: 'x'.repeat(40),
    JOIN_RATE_PER_MINUTE: '1000',
    AUTH_TEST_LOGIN: '1',
    // This suite signs in dozens of times; the limits get their own test below.
    RATE_LIMIT_AUTH_PER_MINUTE: '1000',
    RATE_LIMIT_LINKS_PER_MINUTE: '1000',
  });
  ctx = await buildApp(env, { db, google: fakeGoogle });
  await ctx.app.listen({ host: '127.0.0.1', port: 0 });
  wsBase = `ws://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}/ws`;
}, 120_000);

afterAll(async () => {
  await ctx?.app.close();
  await db?.close();
  await mongod?.stop();
});

/** Cookie jar of one: turns Set-Cookie headers into a Cookie header. */
function cookiesFrom(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw as string] : [];
  return list.map((c: string) => c.split(';')[0]).join('; ');
}

async function login(sub: string, email = `${sub}@example.com`) {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/auth/google',
    headers: JSON_HEADERS,
    payload: { credential: `valid:${sub}:${email}` },
  });
  expect(res.statusCode).toBe(200);
  return { cookie: cookiesFrom(res), body: res.json(), res };
}

const linkBody = (over: Record<string, unknown> = {}) => ({
  localRecordingId: 'rec-1',
  senderDeviceId: 'dev-1',
  title: 'Demo',
  durationMs: 1000,
  sizeBytes: 123,
  mime: 'video/mp4',
  thumbnail: THUMB,
  ...over,
});

async function createLink(cookie: string, over: Record<string, unknown> = {}) {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/links',
    headers: { ...JSON_HEADERS, cookie },
    payload: linkBody(over),
  });
  return res;
}

describe('basics', () => {
  it('serves health and rtc config, with CORS only for allowed origins', async () => {
    expect((await ctx.app.inject('/health')).json()).toEqual({ ok: true });
    expect((await ctx.app.inject('/rtc-config')).json().iceServers[0].urls).toContain('stun:');
    const ok = await ctx.app.inject({ url: '/health', headers: { origin: ORIGIN } });
    expect(ok.headers['access-control-allow-origin']).toBe(ORIGIN);
    const bad = await ctx.app.inject({
      url: '/health',
      headers: { origin: 'https://evil.example' },
    });
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rejects state-changing requests from foreign origins', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/auth/google',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      payload: { credential: 'valid:x:x@example.com' },
    });
    expect(res.statusCode).toBe(403);
  });
});

describe('auth', () => {
  it('signs in with Google and sets httpOnly cookies', async () => {
    const { res, body } = await login('alice');
    expect(body.user).toMatchObject({ email: 'alice@example.com', name: 'User alice' });
    expect(body.accessToken).toBeUndefined();
    const set = res.headers['set-cookie'] as string[];
    const access = set.find((c) => c.startsWith('cc_at='))!;
    const refresh = set.find((c) => c.startsWith('cc_rt='))!;
    expect(access).toMatch(/HttpOnly/);
    expect(access).toMatch(/SameSite=Lax/);
    expect(access).toMatch(/Path=\//);
    expect(refresh).toMatch(/Path=\/auth/);
  });

  it('rejects bad Google tokens and malformed bodies', async () => {
    const bad = await ctx.app.inject({
      method: 'POST',
      url: '/auth/google',
      headers: JSON_HEADERS,
      payload: { credential: 'forged-token-forged-token' },
    });
    expect(bad.statusCode).toBe(401);
    const malformed = await ctx.app.inject({
      method: 'POST',
      url: '/auth/google',
      headers: JSON_HEADERS,
      payload: {},
    });
    expect(malformed.statusCode).toBe(400);
  });

  it('returns /me for the cookie, and 401 without it', async () => {
    const { cookie } = await login('bob');
    expect((await ctx.app.inject({ url: '/me', headers: { cookie } })).json().email).toBe(
      'bob@example.com',
    );
    expect((await ctx.app.inject('/me')).statusCode).toBe(401);
  });

  it('gives the extension tokens in the body and accepts a bearer token', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/auth/google?client=extension',
      headers: JSON_HEADERS,
      payload: { credential: 'valid:ext:ext@example.com' },
    });
    const body = res.json();
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(body.accessToken).toBeTruthy();
    expect(body.refreshToken).toBeTruthy();
    const me = await ctx.app.inject({
      url: '/me',
      headers: { authorization: `Bearer ${body.accessToken}` },
    });
    expect(me.json().email).toBe('ext@example.com');

    // Rotation: a refresh token works once, then it's dead.
    const r1 = await ctx.app.inject({
      method: 'POST',
      url: '/auth/refresh?client=extension',
      headers: JSON_HEADERS,
      payload: { refreshToken: body.refreshToken },
    });
    expect(r1.statusCode).toBe(200);
    expect(r1.json().refreshToken).not.toBe(body.refreshToken);
    const r2 = await ctx.app.inject({
      method: 'POST',
      url: '/auth/refresh?client=extension',
      headers: JSON_HEADERS,
      payload: { refreshToken: body.refreshToken },
    });
    expect(r2.statusCode).toBe(401);
  });

  it('refreshes from the cookie and logs out', async () => {
    const { cookie } = await login('carol');
    const refreshed = await ctx.app.inject({
      method: 'POST',
      url: '/auth/refresh',
      headers: { ...JSON_HEADERS, cookie },
    });
    expect(refreshed.statusCode).toBe(200);
    const next = cookiesFrom(refreshed);
    const out = await ctx.app.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: { ...JSON_HEADERS, cookie: next },
    });
    expect(out.statusCode).toBe(204);
    const again = await ctx.app.inject({
      method: 'POST',
      url: '/auth/refresh',
      headers: { ...JSON_HEADERS, cookie: next },
    });
    expect(again.statusCode).toBe(401);
  });

  it('has a test-only login when enabled', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/auth/test-login',
      headers: JSON_HEADERS,
      payload: { email: 'tester@example.com' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.email).toBe('tester@example.com');
  });
});

describe('links', () => {
  it('requires sign-in', async () => {
    expect((await createLink('')).statusCode).toBe(401);
    expect((await ctx.app.inject('/links')).statusCode).toBe(401);
  });

  it('creates, reuses, lists and exposes public metadata', async () => {
    const { cookie } = await login('dave');
    const first = await createLink(cookie);
    expect(first.statusCode).toBe(201);
    const { slug, url } = first.json();
    expect(url).toBe(`${ORIGIN}/v/${slug}`);

    const again = await createLink(cookie, { title: 'Renamed' });
    expect(again.statusCode).toBe(200);
    expect(again.json().slug).toBe(slug);

    const list = (await ctx.app.inject({ url: '/links', headers: { cookie } })).json().links;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      slug,
      title: 'Renamed',
      status: 'active',
      online: false,
      viewCount: 0,
    });

    const pub = (await ctx.app.inject(`/links/${slug}/public`)).json();
    expect(pub).toMatchObject({
      slug,
      title: 'Renamed',
      status: 'active',
      hasThumbnail: true,
      online: false,
    });
    expect(pub).not.toHaveProperty('ownerId');
    expect(pub).not.toHaveProperty('senderDeviceId');

    const thumb = await ctx.app.inject(`/links/${slug}/thumbnail.jpg`);
    expect(thumb.headers['content-type']).toBe('image/jpeg');
    expect(thumb.rawPayload.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  });

  it('only the owner can change a link', async () => {
    const { cookie: owner } = await login('erin');
    const { cookie: stranger } = await login('frank');
    const { slug } = (await createLink(owner)).json();

    const steal = await ctx.app.inject({
      method: 'PATCH',
      url: `/links/${slug}`,
      headers: { ...JSON_HEADERS, cookie: stranger },
      payload: { title: 'mine now' },
    });
    expect(steal.statusCode).toBe(404);

    const patched = await ctx.app.inject({
      method: 'PATCH',
      url: `/links/${slug}`,
      headers: { ...JSON_HEADERS, cookie: owner },
      payload: { allowDownload: false, expiresAt: new Date(Date.now() - 1000).toISOString() },
    });
    expect(patched.json()).toMatchObject({ allowDownload: false, status: 'expired' });
    expect((await ctx.app.inject(`/links/${slug}/public`)).json()).toMatchObject({
      status: 'expired',
      title: '',
    });
    expect((await ctx.app.inject(`/links/${slug}/thumbnail.jpg`)).statusCode).toBe(404);
  });

  it('revokes and deletes', async () => {
    const { cookie } = await login('gina');
    const { slug } = (await createLink(cookie)).json();
    const revoked = await ctx.app.inject({
      method: 'POST',
      url: `/links/${slug}/revoke`,
      headers: { ...JSON_HEADERS, cookie },
    });
    expect(revoked.json()).toMatchObject({ status: 'revoked', keepSharing: false });
    const del = await ctx.app.inject({
      method: 'DELETE',
      url: `/links/${slug}`,
      headers: { origin: ORIGIN, cookie },
    });
    expect(del.statusCode).toBe(204);
    expect((await ctx.app.inject(`/links/${slug}/public`)).statusCode).toBe(404);
  });

  it('validates input', async () => {
    const { cookie } = await login('hank');
    expect((await createLink(cookie, { thumbnail: 'data:image/png;base64,AAAA' })).statusCode).toBe(
      400,
    );
    expect((await createLink(cookie, { localRecordingId: '../../etc' })).statusCode).toBe(400);
    expect((await ctx.app.inject('/links/bad/public')).statusCode).toBe(400);
  });

  it('DELETE /me removes the user, links and sessions', async () => {
    const { cookie } = await login('ivy');
    const { slug } = (await createLink(cookie)).json();
    const res = await ctx.app.inject({
      method: 'DELETE',
      url: '/me',
      headers: { origin: ORIGIN, cookie },
    });
    expect(res.statusCode).toBe(204);
    expect((await ctx.app.inject(`/links/${slug}/public`)).statusCode).toBe(404);
    expect((await ctx.app.inject({ url: '/me', headers: { cookie } })).statusCode).toBe(401);
  });
});

describe('signaling over WebSocket', () => {
  function open(opts: { origin?: string; cookie?: string } = {}): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsBase, {
        origin: opts.origin ?? ORIGIN,
        headers: opts.cookie ? { cookie: opts.cookie } : {},
      });
      ws.once('open', () => resolve(ws));
      ws.once('error', reject);
      ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    });
  }
  const next = (ws: WebSocket) =>
    new Promise<ServerMessage>((resolve) =>
      ws.once('message', (d) => resolve(JSON.parse(d.toString()))),
    );
  const send = (ws: WebSocket, m: object) => ws.send(JSON.stringify(m));

  it('rejects unknown origins', async () => {
    await expect(open({ origin: 'https://evil.example' })).rejects.toThrow('403');
  });

  it('hosts with cookie auth, counts the view, and kicks the viewer on revoke', async () => {
    const { cookie } = await login('jack');
    const { slug } = (await createLink(cookie)).json();

    const anon = await open();
    send(anon, { type: 'host', slugs: [slug] });
    expect(await next(anon)).toMatchObject({ type: 'error', code: 'unauthenticated' });
    anon.close();

    const host = await open({ cookie });
    send(host, { type: 'host', slugs: [slug] });
    expect(await next(host)).toEqual({ type: 'hosted', slugs: [slug], rejected: [] });

    const listed = (await ctx.app.inject({ url: '/links', headers: { cookie } })).json().links[0];
    expect(listed.online).toBe(true);

    const viewer = await open();
    const hostSees = next(host);
    send(viewer, { type: 'join', slug });
    const joined = await next(viewer);
    expect(joined.type).toBe('joined');
    const viewerId = (joined as { viewerId: string }).viewerId;
    expect((await hostSees).type).toBe('viewer-joined');

    send(host, { type: 'delivered', slug, viewerId, bytes: 123 });
    await expect
      .poll(
        async () =>
          (await ctx.app.inject({ url: '/links', headers: { cookie } })).json().links[0].viewCount,
      )
      .toBe(1);

    const kicked = next(viewer);
    await ctx.app.inject({
      method: 'POST',
      url: `/links/${slug}/revoke`,
      headers: { ...JSON_HEADERS, cookie },
    });
    expect(await kicked).toEqual({ type: 'revoked' });

    const late = await open();
    send(late, { type: 'join', slug });
    expect(await next(late)).toEqual({ type: 'refused', reason: 'revoked' });
    for (const ws of [host, viewer, late]) ws.close();
  });

  it('refuses hosting someone else’s link', async () => {
    const { cookie: owner } = await login('kate');
    const { cookie: other } = await login('liam');
    const { slug } = (await createLink(owner)).json();
    const ws = await open({ cookie: other });
    send(ws, { type: 'host', slugs: [slug] });
    expect(await next(ws)).toEqual({
      type: 'hosted',
      slugs: [],
      rejected: [{ slug, reason: 'not-owner' }],
    });
    ws.close();
  });
});

describe('rate limits', () => {
  it('limits auth attempts per IP and answers 429 with a clear message', async () => {
    const env = loadEnv({
      NODE_ENV: 'test',
      WEB_ORIGIN: ORIGIN,
      JWT_SECRET: 'x'.repeat(40),
      RATE_LIMIT_AUTH_PER_MINUTE: '3',
      RATE_LIMIT_RTC_PER_MINUTE: '2',
    });
    const limited = await buildApp(env, { db, google: fakeGoogle });
    try {
      const attempt = () =>
        limited.app.inject({
          method: 'POST',
          url: '/auth/google',
          headers: JSON_HEADERS,
          payload: { credential: 'forged-token-forged-token' },
        });
      const codes = [];
      for (let i = 0; i < 4; i++) codes.push((await attempt()).statusCode);
      expect(codes).toEqual([401, 401, 401, 429]);
      const res = await attempt();
      expect(res.json()).toMatchObject({ error: 'rate-limited' });
      expect(res.headers['retry-after']).toBeDefined();

      const rtc = [];
      for (let i = 0; i < 3; i++) rtc.push((await limited.app.inject('/rtc-config')).statusCode);
      expect(rtc).toEqual([200, 200, 429]);
      // Health checks are never limited.
      for (let i = 0; i < 5; i++)
        expect((await limited.app.inject('/health')).statusCode).toBe(200);
    } finally {
      await limited.app.close();
    }
  });
});

describe('environment', () => {
  it('refuses the test login in production', () => {
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        JWT_SECRET: 'x'.repeat(40),
        AUTH_TEST_LOGIN: '1',
        COOKIE_SECURE: '1',
      }),
    ).toThrow(/AUTH_TEST_LOGIN/);
    expect(() => loadEnv({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40) })).toThrow(
      /COOKIE_SECURE/,
    );
    expect(() => loadEnv({ JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });
});
