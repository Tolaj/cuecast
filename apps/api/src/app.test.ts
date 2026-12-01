import type { PushPayload } from '@cuecast/protocol';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type App } from './app';
import type { GoogleVerifier } from './auth/google';
import { connectDatabase, type Database } from './db/mongo';
import { loadEnv } from './env';
import type { PushSender } from './signaling/push';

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

/** Records pushes instead of sending them. Endpoints ending in /gone act like dead subscriptions. */
const pushes: { endpoint: string; payload: PushPayload }[] = [];
const fakePush: PushSender = {
  publicKey: 'test-vapid-public-key',
  async send(target, payload) {
    if (target.endpoint.endsWith('/gone')) return 'gone';
    pushes.push({ endpoint: target.endpoint, payload });
    return 'sent';
  },
};

let mongod: MongoMemoryServer;
let db: Database;
let ctx: App;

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
  ctx = await buildApp(env, { db, google: fakeGoogle, push: fakePush, pollIntervalMs: 20 });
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
    expect(refresh).toMatch(/Path=\/api\/auth/);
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

describe('signaling over HTTP', () => {
  const SDP = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n';
  const post = (url: string, payload: object, cookie?: string) =>
    ctx.app.inject({
      method: 'POST',
      url,
      headers: { ...JSON_HEADERS, ...(cookie ? { cookie } : {}) },
      payload,
    });
  const get = (url: string, cookie?: string) =>
    ctx.app.inject({ url, headers: cookie ? { cookie } : {} });

  it('connects a viewer: push, offer, answer, one counted view', async () => {
    const { cookie } = await login('jack');
    const { slug } = (await createLink(cookie)).json();
    const endpoint = 'https://push.example/jack';

    const presence = await post(
      '/signal/presence',
      { deviceId: 'dev-1', online: true, push: { endpoint, keys: { p256dh: 'p', auth: 'a' } } },
      cookie,
    );
    expect(presence.json()).toMatchObject({ pushKey: 'test-vapid-public-key' });
    expect((await get('/links', cookie)).json().links[0].online).toBe(true);
    expect((await get(`/links/${slug}/public`)).json().online).toBe(true);

    // The viewer joins and the sender's device gets a push naming the session.
    const join = (await post('/signal/join', { slug })).json();
    expect(join).toMatchObject({ ok: true, senderOnline: true });
    expect(pushes.at(-1)).toEqual({
      endpoint,
      payload: { type: 'viewer', slug, sessionId: join.sessionId, title: 'Demo' },
    });
    const inbox = (await get(`/signal/inbox?deviceId=dev-1&slugs=${slug}`, cookie)).json();
    expect(inbox.sessions).toEqual([{ id: join.sessionId, slug }]);

    // The viewer waits for the offer while the sender posts it.
    const viewerWait = get(`/signal/${join.sessionId}?key=${join.key}&wait=5`);
    const offered = await post(
      `/signal/${join.sessionId}/offer`,
      { sdp: { type: 'offer', sdp: SDP } },
      cookie,
    );
    expect(offered.statusCode).toBe(204);
    expect((await viewerWait).json()).toEqual({
      state: 'offered',
      offer: { type: 'offer', sdp: SDP },
    });

    const senderWait = get(`/signal/${join.sessionId}/answer?wait=5`, cookie);
    const answered = await post(`/signal/${join.sessionId}/answer`, {
      key: join.key,
      sdp: { type: 'answer', sdp: SDP },
    });
    expect(answered.statusCode).toBe(204);
    expect((await senderWait).json()).toMatchObject({ state: 'answered' });

    // Reported twice, counted once.
    for (let i = 0; i < 2; i++) {
      await post(`/signal/${join.sessionId}/delivered`, { bytes: 123 }, cookie);
    }
    expect((await get('/links', cookie)).json().links[0].viewCount).toBe(1);
    expect(
      (await get(`/signal/inbox?deviceId=dev-1&slugs=${slug}`, cookie)).json().sessions,
    ).toEqual([]);
  });

  it('keeps signaling to the right people', async () => {
    const { cookie: owner } = await login('kate');
    const { cookie: other } = await login('liam');
    const { slug } = (await createLink(owner)).json();
    const join = (await post('/signal/join', { slug })).json();

    // Not the owner: can't see or answer for this session.
    expect(
      (await get(`/signal/inbox?deviceId=dev-1&slugs=${slug}`, other)).json().sessions,
    ).toEqual([]);
    const stolen = await post(
      `/signal/${join.sessionId}/offer`,
      { sdp: { type: 'offer', sdp: SDP } },
      other,
    );
    expect(stolen.statusCode).toBe(404);
    expect((await get(`/signal/inbox?deviceId=dev-1&slugs=${slug}`)).statusCode).toBe(401);
    // Wrong viewer key.
    expect((await get(`/signal/${join.sessionId}?key=${'z'.repeat(22)}`)).statusCode).toBe(404);
    // Answering before there's an offer.
    const early = await post(`/signal/${join.sessionId}/answer`, {
      key: join.key,
      sdp: { type: 'answer', sdp: SDP },
    });
    expect(early.statusCode).toBe(409);
  });

  it('tells waiting viewers about revocation, and refuses new ones', async () => {
    const { cookie } = await login('mona');
    const { slug } = (await createLink(cookie)).json();
    const join = (await post('/signal/join', { slug })).json();
    // No presence yet: the sender isn't online, the viewer has to wait.
    expect(join.senderOnline).toBe(false);

    const waiting = get(`/signal/${join.sessionId}?key=${join.key}&wait=5`);
    await post(`/links/${slug}/revoke`, {}, cookie);
    expect((await waiting).json()).toEqual({ state: 'closed', reason: 'revoked' });
    expect((await post('/signal/join', { slug })).json()).toEqual({ ok: false, reason: 'revoked' });
    expect((await post('/signal/join', { slug: 'NoSuchLink000000' })).json()).toEqual({
      ok: false,
      reason: 'not-found',
    });
  });

  it('long-polls the inbox and wakes when a viewer arrives', async () => {
    const { cookie } = await login('nina');
    const { slug } = (await createLink(cookie)).json();
    const started = Date.now();
    const inbox = get(`/signal/inbox?deviceId=dev-1&slugs=${slug}&wait=5`, cookie);
    setTimeout(() => void post('/signal/join', { slug }), 150);
    const { sessions } = (await inbox).json();
    expect(sessions).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(4000);
    // A viewer already being connected is left out, so the poll waits for someone new.
    const again = await get(
      `/signal/inbox?deviceId=dev-1&slugs=${slug}&skip=${sessions[0].id}`,
      cookie,
    );
    expect(again.json().sessions).toEqual([]);
    // Polling the inbox counts as being online.
    expect((await get(`/links/${slug}/public`)).json().online).toBe(true);
  });

  it('forgets dead push subscriptions and goes offline when told', async () => {
    const { cookie } = await login('owen');
    const { slug } = (await createLink(cookie)).json();
    const endpoint = 'https://push.example/gone';
    await post(
      '/signal/presence',
      { deviceId: 'dev-1', online: true, push: { endpoint, keys: { p256dh: 'p', auth: 'a' } } },
      cookie,
    );
    await post('/signal/join', { slug });
    expect(await db.m.devices.countDocuments({ 'push.endpoint': endpoint })).toBe(0);

    await post('/signal/presence', { deviceId: 'dev-1', online: false }, cookie);
    expect((await get(`/links/${slug}/public`)).json().online).toBe(false);
  });

  it('caps viewers per link', async () => {
    const { cookie } = await login('pia');
    const { slug } = (await createLink(cookie)).json();
    const capped = await buildApp(
      loadEnv({ NODE_ENV: 'test', JWT_SECRET: 'x'.repeat(40), MAX_VIEWERS_PER_LINK: '1' }),
      { db, google: fakeGoogle, push: fakePush },
    );
    const join = () =>
      capped.app.inject({
        method: 'POST',
        url: '/signal/join',
        headers: JSON_HEADERS,
        payload: { slug },
      });
    expect((await join()).json().ok).toBe(true);
    expect((await join()).json()).toEqual({ ok: false, reason: 'full' });
    await capped.app.close();
  });
});

describe('recording records', () => {
  const send = (
    method: 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
    cookie?: string,
  ) =>
    ctx.app.inject({
      method,
      url,
      headers: { ...JSON_HEADERS, ...(cookie ? { cookie } : {}) },
      ...(payload ? { payload } : {}),
    });
  const get = (url: string, cookie?: string) =>
    ctx.app.inject({ url, headers: cookie ? { cookie } : {} });
  const record = (over: Record<string, unknown> = {}) => ({
    deviceId: 'web-1',
    kind: 'web',
    name: 'Demo',
    createdAt: 1_700_000_000_000,
    durationMs: 5000,
    size: 4096,
    mime: 'video/webm',
    thumbnail: THUMB,
    ...over,
  });

  it('needs sign-in, and keeps accounts apart', async () => {
    expect((await get('/recordings')).statusCode).toBe(401);
    const { cookie: a } = await login('rita');
    const { cookie: b } = await login('sam');
    expect((await send('POST', '/recordings/r-1', record(), a)).statusCode).toBe(200);
    expect((await get('/recordings', a)).json().recordings).toHaveLength(1);
    expect((await get('/recordings', b)).json().recordings).toEqual([]);
    expect((await send('PATCH', '/recordings/r-1', { name: 'Mine' }, b)).statusCode).toBe(404);
  });

  it('stores one record per recording and lists every device that holds it', async () => {
    const { cookie } = await login('tess');
    await send('POST', '/recordings/r-2', record(), cookie);
    await send('POST', '/recordings/r-2', record({ name: 'Renamed here' }), cookie);
    const copy = await send(
      'POST',
      '/recordings/r-2',
      record({ deviceId: 'ext-1', kind: 'extension' }),
      cookie,
    );
    const body = copy.json();
    expect(body).toMatchObject({ id: 'r-2', name: 'Demo', deleteRequested: false });
    expect(body.holders.map((h: { deviceId: string }) => h.deviceId).sort()).toEqual([
      'ext-1',
      'web-1',
    ]);
    const list = (await get('/recordings', cookie)).json().recordings;
    expect(list).toHaveLength(1);
    expect((await send('PATCH', '/recordings/r-2', { name: 'New name' }, cookie)).json().name).toBe(
      'New name',
    );
  });

  it('validates input', async () => {
    const { cookie } = await login('uma');
    expect((await send('POST', '/recordings/r-3', record({ name: '' }), cookie)).statusCode).toBe(
      400,
    );
    expect(
      (await send('POST', '/recordings/r-3', record({ kind: 'phone' }), cookie)).statusCode,
    ).toBe(400);
    expect(
      (
        await send(
          'POST',
          '/recordings/r-3',
          record({ thumbnail: 'data:text/html;base64,AAAA' }),
          cookie,
        )
      ).statusCode,
    ).toBe(400);
  });

  it('deleting from a holder removes it, from another device only asks', async () => {
    const { cookie } = await login('vic');
    await send('POST', '/recordings/r-4', record(), cookie);
    await send('POST', '/recordings/r-4', record({ deviceId: 'ext-1', kind: 'extension' }), cookie);
    // A device that doesn't hold the video can only ask.
    await send('DELETE', '/recordings/r-4?deviceId=phone-1', undefined, cookie);
    const asked = (await get('/recordings', cookie)).json().recordings[0];
    expect(asked.deleteRequested).toBe(true);
    expect(asked.holders).toHaveLength(2);
    // Each holder deletes its own copy; the record goes with the last one.
    await send('DELETE', '/recordings/r-4?deviceId=web-1', undefined, cookie);
    expect((await get('/recordings', cookie)).json().recordings[0].holders).toHaveLength(1);
    await send('DELETE', '/recordings/r-4?deviceId=ext-1', undefined, cookie);
    expect((await get('/recordings', cookie)).json().recordings).toEqual([]);
  });

  it('makes a private link for another device, and only its owner can join it', async () => {
    const { cookie } = await login('wes');
    const { cookie: other } = await login('xia');
    await send('POST', '/recordings/r-5', record(), cookie);
    // The only holder is the asking device: nothing to fetch from.
    expect(
      (await send('POST', '/recordings/r-5/fetch', { deviceId: 'web-1' }, cookie)).statusCode,
    ).toBe(409);
    await send('POST', '/signal/presence', { deviceId: 'web-1', online: true }, cookie);
    const asked = await send('POST', '/recordings/r-5/fetch', { deviceId: 'ext-2' }, cookie);
    expect(asked.statusCode).toBe(200);
    const { slug, senderDeviceId, online } = asked.json();
    expect(senderDeviceId).toBe('web-1');
    expect(online).toBe(true);
    // The same link is reused for the next request.
    expect(
      (await send('POST', '/recordings/r-5/fetch', { deviceId: 'ext-2' }, cookie)).json().slug,
    ).toBe(slug);

    // Strangers and signed-out viewers can't join, see it, or find it in a public page.
    expect((await send('POST', '/signal/join', { slug })).json()).toEqual({
      ok: false,
      reason: 'not-found',
    });
    expect((await send('POST', '/signal/join', { slug }, other)).json()).toEqual({
      ok: false,
      reason: 'not-found',
    });
    expect((await get(`/links/${slug}/public`)).statusCode).toBe(404);
    expect((await get(`/links/${slug}/thumbnail.jpg`)).statusCode).toBe(404);
    const joined = (await send('POST', '/signal/join', { slug }, cookie)).json();
    expect(joined).toMatchObject({ ok: true, senderOnline: true });
    // The holder's inbox lists it even before the device has heard of the link.
    const inbox = (await get('/signal/inbox?deviceId=web-1&slugs=', cookie)).json();
    expect(inbox.sessions).toEqual([{ id: joined.sessionId, slug }]);

    // It is a link for the owner's devices to host, but marked so the library can leave it out.
    const links = (await get('/links', cookie)).json().links;
    expect(links.find((l: { slug: string }) => l.slug === slug)).toMatchObject({
      kind: 'device',
      senderDeviceId: 'web-1',
      localRecordingId: 'r-5',
    });
  });

  it('never counts a device transfer as a view, and never replaces a shared link', async () => {
    const { cookie } = await login('yan');
    const shared = (
      await createLink(cookie, { localRecordingId: 'r-6', senderDeviceId: 'web-1' })
    ).json();
    await send('POST', '/recordings/r-6', record(), cookie);
    const { slug } = (
      await send('POST', '/recordings/r-6/fetch', { deviceId: 'ext-2' }, cookie)
    ).json();
    expect(slug).not.toBe(shared.slug);
    const joined = (await send('POST', '/signal/join', { slug }, cookie)).json();
    await send('POST', '/signal/presence', { deviceId: 'web-1', online: true }, cookie);
    await send(`POST`, `/signal/${joined.sessionId}/delivered`, { bytes: 10 }, cookie);
    const links = (await get('/links', cookie)).json().links;
    expect(links.find((l: { slug: string }) => l.slug === slug).viewCount).toBe(0);
    expect(links.find((l: { slug: string }) => l.slug === shared.slug).kind).toBe('share');
  });

  it('removes records with the account', async () => {
    const { cookie } = await login('zoe');
    await send('POST', '/recordings/r-7', record(), cookie);
    expect((await send('DELETE', '/me', undefined, cookie)).statusCode).toBe(204);
    expect(await db.m.recordings.countDocuments({ recordingId: 'r-7' })).toBe(0);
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
    expect(() =>
      loadEnv({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), COOKIE_SECURE: 'false' }),
    ).toThrow(/COOKIE_SECURE/);
    // Secure cookies follow the web app's scheme unless set explicitly.
    expect(
      loadEnv({ JWT_SECRET: 'x'.repeat(40), WEB_ORIGIN: 'https://a.example' }).COOKIE_SECURE,
    ).toBe(true);
    expect(() => loadEnv({ JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });
});
