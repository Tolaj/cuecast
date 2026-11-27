import type { AddressInfo } from 'node:net';
import type { ServerMessage } from '@cuecast/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildApp, type App } from './app';
import { loadEnv } from './env';
import { slugForSecret } from './signaling/hub';

const ORIGIN = 'http://localhost:3000';
let ctx: App;
let base: string;

beforeAll(async () => {
  ctx = await buildApp(
    loadEnv({ NODE_ENV: 'test', WEB_ORIGINS: ORIGIN, JOIN_RATE_PER_MINUTE: '3' }),
  );
  await ctx.app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = ctx.app.server.address() as AddressInfo;
  base = `127.0.0.1:${port}`;
});

afterAll(async () => {
  await ctx.app.close();
});

function open(origin = ORIGIN): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${base}/ws`, { origin });
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
    ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
  });
}

function next(ws: WebSocket): Promise<ServerMessage> {
  return new Promise((resolve) => ws.once('message', (d) => resolve(JSON.parse(d.toString()))));
}

describe('HTTP', () => {
  it('serves health and rtc config', async () => {
    expect((await ctx.app.inject('/health')).json()).toEqual({ ok: true });
    const rtc = await ctx.app.inject('/rtc-config');
    expect(rtc.headers['cache-control']).toBe('no-store');
    expect(rtc.json().iceServers[0].urls).toContain('stun:');
  });

  it('only allows CORS from allowlisted origins', async () => {
    const ok = await ctx.app.inject({ url: '/health', headers: { origin: ORIGIN } });
    expect(ok.headers['access-control-allow-origin']).toBe(ORIGIN);
    const bad = await ctx.app.inject({
      url: '/health',
      headers: { origin: 'https://evil.example' },
    });
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('WebSocket signaling', () => {
  it('rejects unknown origins', async () => {
    await expect(open('https://evil.example')).rejects.toThrow('403');
  });

  it('hosts, joins and relays', async () => {
    const secret = 'integration-secret-012345';
    const host = await open();
    host.send(JSON.stringify({ type: 'host', secrets: [secret] }));
    expect(await next(host)).toEqual({ type: 'hosted', slugs: [slugForSecret(secret)] });

    const viewer = await open();
    const hostSees = next(host);
    viewer.send(JSON.stringify({ type: 'join', slug: slugForSecret(secret) }));
    expect((await next(viewer)).type).toBe('joined');
    expect((await hostSees).type).toBe('viewer-joined');

    const leftNotice = next(viewer);
    host.close();
    expect(await leftNotice).toEqual({ type: 'host-left' });
    viewer.close();
  });

  it('rejects malformed messages', async () => {
    const ws = await open();
    ws.send('{"type":"join","slug":"x"}');
    expect((await next(ws)).type).toBe('error');
    ws.close();
  });

  it('rate-limits joins', async () => {
    const ws = await open();
    const replies: ServerMessage[] = [];
    for (let i = 0; i < 4; i++) {
      ws.send(JSON.stringify({ type: 'join', slug: 'AAAAAAAAAAAAAAAA' }));
      replies.push(await next(ws));
    }
    // The earlier test used some of this IP's budget, so at least the last one is refused.
    expect(replies.at(-1)).toMatchObject({ type: 'error', code: 'rate-limited' });
    ws.close();
  });
});
