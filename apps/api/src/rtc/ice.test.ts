import { describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../env';
import { IceServerProvider } from './ice';

const base = { JWT_SECRET: 'x'.repeat(40), NODE_ENV: 'test' };
const log = { warn: vi.fn() };
const TURN = {
  urls: ['turn:turn.cloudflare.com:3478?transport=udp'],
  username: 'u',
  credential: 'c',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('IceServerProvider', () => {
  it('serves STUN only when TURN is not configured', async () => {
    const fetchMock = vi.fn();
    const p = new IceServerProvider(loadEnv(base), log, fetchMock);
    const cfg = await p.get();
    expect(cfg.iceServers.every((s) => String(s.urls).startsWith('stun:'))).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('mints Cloudflare credentials server-side and caches them for half their life', async () => {
    let now = 1_000_000;
    const fetchMock = vi.fn(async () => json({ iceServers: TURN }));
    const env = loadEnv({
      ...base,
      CLOUDFLARE_TURN_KEY_ID: 'key',
      CLOUDFLARE_TURN_API_TOKEN: 'secret',
      TURN_TTL_SECONDS: '3600',
    });
    const p = new IceServerProvider(env, log, fetchMock as unknown as typeof fetch, () => now);

    const cfg = await p.get();
    expect(cfg.iceServers.at(-1)).toEqual(TURN);
    expect(cfg.iceServers[0]?.urls).toContain('stun:');
    expect(cfg.expiresAt).toBe(now + 3600_000);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://rtc.live.cloudflare.com/v1/turn/keys/key/credentials/generate-ice-servers',
    );
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer secret');

    await p.get();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    now += 1801_000;
    await p.get();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('accepts the array response shape and shares one request between concurrent callers', async () => {
    const fetchMock = vi.fn(async () =>
      json({ iceServers: [TURN, { urls: 'stun:stun.cloudflare.com:3478' }] }),
    );
    const env = loadEnv({ ...base, CLOUDFLARE_TURN_KEY_ID: 'k', CLOUDFLARE_TURN_API_TOKEN: 't' });
    const p = new IceServerProvider(env, log, fetchMock as unknown as typeof fetch);
    const [a, b] = await Promise.all([p.get(), p.get()]);
    expect(a).toBe(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a.iceServers).toContainEqual(TURN);
  });

  it('falls back to STUN when Cloudflare fails, without leaking the token', async () => {
    const fetchMock = vi.fn(async () => json({ error: 'nope' }, 500));
    const env = loadEnv({
      ...base,
      CLOUDFLARE_TURN_KEY_ID: 'k',
      CLOUDFLARE_TURN_API_TOKEN: 'super-secret',
    });
    const p = new IceServerProvider(env, log, fetchMock as unknown as typeof fetch);
    const cfg = await p.get();
    expect(cfg.expiresAt).toBeUndefined();
    expect(JSON.stringify(cfg)).not.toContain('super-secret');
    expect(log.warn).toHaveBeenCalled();
  });
});
