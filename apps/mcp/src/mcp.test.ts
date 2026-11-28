import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BridgeServerMessage, Marker, RecordingSummary } from '@cuecast/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { Bridge } from './bridge';
import { loadConfig, type CuecastConfig } from './config';
import { registerTools } from './tools';

const ORIGIN = 'http://localhost:3000';
let port = 47900 + Math.floor(Math.random() * 500);

/**
 * A stand-in for the browser: answers bridge requests from an in-memory "library" so the tools
 * can be exercised end to end without Chrome.
 */
class FakeBrowser {
  ws!: WebSocket;
  state: 'idle' | 'recording' | 'paused' = 'idle';
  markers: Marker[] = [];
  recordings = new Map<string, { summary: RecordingSummary; bytes: Buffer }>();
  signedIn = false;

  async connect(p: number, token: string, origin = ORIGIN): Promise<BridgeServerMessage> {
    this.ws = new WebSocket(`ws://127.0.0.1:${p}`, { origin });
    await new Promise<void>((res, rej) => {
      this.ws.once('open', () => res());
      this.ws.once('error', rej);
      this.ws.once('unexpected-response', (_q, r) => rej(new Error(`HTTP ${r.statusCode}`)));
    });
    const first = new Promise<BridgeServerMessage>((res) =>
      this.ws.once('message', (d) => res(JSON.parse(d.toString()))),
    );
    this.ws.send(JSON.stringify({ type: 'hello', token, client: 'web', version: 'test' }));
    const reply = await first;
    this.ws.on('message', (d) => this.onMessage(JSON.parse(d.toString())));
    return reply;
  }

  private respond(id: number, result: unknown, error?: { code: string; message: string }) {
    this.ws.send(JSON.stringify({ type: 'response', id, ok: !error, result, error }));
  }

  private onMessage(msg: BridgeServerMessage) {
    if (msg.type !== 'request') return;
    const p = msg.params as Record<string, unknown>;
    const notRec = () =>
      this.respond(msg.id, undefined, { code: 'not-recording', message: 'Not recording' });
    switch (msg.method) {
      case 'status':
        return this.respond(msg.id, {
          client: 'web',
          state: this.state,
          elapsedMs: 1000,
          markers: this.markers.length,
          signedIn: this.signedIn,
          userEmail: this.signedIn ? 'a@example.com' : null,
          recordings: this.recordings.size,
          awaitingPicker: false,
        });
      case 'start':
        this.state = 'recording';
        this.markers = [];
        return this.respond(msg.id, { state: 'recording' });
      case 'addMarker':
        if (this.state === 'idle') return notRec();
        this.markers.push({ atMs: this.markers.length * 1000, label: String(p.label) });
        return this.respond(msg.id, {
          atMs: (this.markers.length - 1) * 1000,
          label: p.label,
          count: this.markers.length,
        });
      case 'stop': {
        if (this.state === 'idle') return notRec();
        this.state = 'idle';
        const bytes = Buffer.alloc(2.5 * 1024 * 1024, 7);
        const summary: RecordingSummary = {
          recordingId: 'rec-1',
          title: 'Demo: sign/up?',
          createdAt: new Date().toISOString(),
          durationMs: 3000,
          sizeBytes: bytes.length,
          mime: 'video/webm',
          markers: this.markers,
          shareUrl: null,
        };
        this.recordings.set('rec-1', { summary, bytes });
        return this.respond(msg.id, summary);
      }
      case 'get': {
        const r = this.recordings.get(String(p.recordingId));
        return r
          ? this.respond(msg.id, r.summary)
          : this.respond(msg.id, undefined, { code: 'not-found', message: 'No such recording.' });
      }
      case 'read': {
        const r = this.recordings.get(String(p.recordingId))!;
        const offset = Number(p.offset);
        const slice = r.bytes.subarray(offset, offset + Number(p.length));
        return this.respond(msg.id, {
          data: slice.toString('base64'),
          eof: offset + slice.length >= r.bytes.length,
          size: r.bytes.length,
          mime: r.summary.mime,
          title: r.summary.title,
        });
      }
      case 'share':
        return this.signedIn
          ? this.respond(msg.id, {
              url: 'http://localhost:3000/v/AbCdEfGh12345678',
              slug: 'AbCdEfGh12345678',
            })
          : this.respond(msg.id, undefined, { code: 'not-signed-in', message: 'Sign in' });
      default:
        return this.respond(msg.id, undefined, { code: 'unsupported', message: 'nope' });
    }
  }
}

let home: string;
let config: CuecastConfig;
let bridge: Bridge;
let client: Client;
const browsers: FakeBrowser[] = [];

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'cuecast-mcp-'));
  port += 1;
  config = await loadConfig({ CUECAST_HOME: home, CUECAST_BRIDGE_PORT: String(port) });
  bridge = new Bridge({
    port,
    pairingToken: config.pairingToken,
    allowedOrigins: config.allowedOrigins,
  });
  await bridge.start();

  const server = new McpServer(
    { name: 'cuecast', version: 'test' },
    { capabilities: { logging: {} } },
  );
  registerTools(server, bridge, config);
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test-agent', version: '1.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
});

afterEach(async () => {
  for (const b of browsers.splice(0)) b.ws?.close();
  await client.close();
  await bridge.close();
});

async function connectBrowser(): Promise<FakeBrowser> {
  const b = new FakeBrowser();
  browsers.push(b);
  const reply = await b.connect(port, config.pairingToken);
  expect(reply.type).toBe('welcome');
  return b;
}

type ToolResult = { content: { type: string; text?: string; data?: string }[]; isError?: boolean };
const call = async (name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args })) as ToolResult;
const textOf = (r: ToolResult) => r.content.map((c) => c.text ?? '').join('\n');

describe('config', () => {
  it('creates a private config with a pairing token, then reuses it', async () => {
    expect(config.pairingToken).toMatch(/^cc_pair_[A-Za-z0-9_-]{32}$/);
    const st = await stat(join(home, 'config.json'));
    expect(st.mode & 0o777).toBe(0o600);
    const again = await loadConfig({ CUECAST_HOME: home });
    expect(again.pairingToken).toBe(config.pairingToken);
    expect(JSON.parse(await readFile(join(home, 'config.json'), 'utf8')).pairingToken).toBe(
      config.pairingToken,
    );
  });
});

describe('config origins', () => {
  it('trusts the hosted web app out of the box', async () => {
    const cfg = await loadConfig({ CUECAST_HOME: home });
    expect(cfg.webUrl).toBe('https://cuecast.swapniljadhav.com');
    expect(cfg.allowedOrigins).toContain('https://cuecast.swapniljadhav.com');
  });

  it('allows the configured web app and extension IDs', async () => {
    const cfg = await loadConfig({
      CUECAST_HOME: home,
      CUECAST_WEB_URL: 'https://app.cuecast.example',
      CUECAST_EXTENSION_ID: 'abcdefghijklmnopabcdefghijklmnop',
    });
    expect(cfg.allowedOrigins).toEqual(
      expect.arrayContaining([
        'https://app.cuecast.example',
        'chrome-extension://abcdefghijklmnopabcdefghijklmnop',
        'chrome-extension://bellaghpfgphillbcbooimdnhejkhghp',
      ]),
    );
  });
});

describe('bridge security', () => {
  it('rejects other origins', async () => {
    const b = new FakeBrowser();
    await expect(b.connect(port, config.pairingToken, 'https://evil.example')).rejects.toThrow(
      '401',
    );
  });

  it('rejects a wrong pairing code', async () => {
    const b = new FakeBrowser();
    browsers.push(b);
    const reply = await b.connect(port, 'cc_pair_wrongwrongwrongwrongwrongwrongwrong');
    expect(reply).toEqual({ type: 'bye', reason: 'bad-token' });
    expect(bridge.connected).toBe(false);
  });

  it('replaces the previous client with a newer one', async () => {
    const first = await connectBrowser();
    const bye = new Promise((res) =>
      first.ws.once('message', (d) => res(JSON.parse(d.toString()))),
    );
    await connectBrowser();
    expect(await bye).toEqual({ type: 'bye', reason: 'replaced' });
    expect(bridge.connected).toBe(true);
  });
});

describe('tools', () => {
  it('lists every tool from the spec', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'cuecast_add_marker',
        'cuecast_create_share_link',
        'cuecast_delete_recording',
        'cuecast_export_recording',
        'cuecast_get_recording',
        'cuecast_list_recordings',
        'cuecast_pause',
        'cuecast_resume',
        'cuecast_rename_recording',
        'cuecast_start_recording',
        'cuecast_status',
        'cuecast_stop_recording',
        'cuecast_take_screenshot',
      ].sort(),
    );
    const del = tools.find((t) => t.name === 'cuecast_delete_recording');
    expect(del?.description).toMatch(/cannot be undone/);
  });

  it('explains how to pair when nothing is connected', async () => {
    const r = await call('cuecast_status');
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain(config.pairingToken);
    expect(textOf(r)).toContain('Settings > AI agents');
  });

  it('records, marks, stops and exports to disk', async () => {
    await connectBrowser();
    expect(textOf(await call('cuecast_status'))).toContain('Connected and ready to record');

    expect((await call('cuecast_start_recording', { source: 'tab' })).isError).toBeFalsy();
    expect(textOf(await call('cuecast_add_marker', { label: 'Open settings' }))).toContain(
      'Marker 1',
    );
    await call('cuecast_add_marker', { label: 'Save' });

    const stopped = await call('cuecast_stop_recording');
    expect(textOf(stopped)).toContain('2 markers');

    const out = join(home, 'exports');
    const exported = await call('cuecast_export_recording', {
      recordingId: 'rec-1',
      path: `${out}/`,
    });
    expect(exported.isError).toBeFalsy();
    const file = join(out, 'Demo- sign-up-.webm');
    expect(textOf(exported)).toContain(file);
    expect((await stat(file)).size).toBe(2.5 * 1024 * 1024);

    // Exporting again never overwrites.
    const again = await call('cuecast_export_recording', { recordingId: 'rec-1', path: `${out}/` });
    expect(textOf(again)).toContain('Demo- sign-up- (2).webm');

    const got = await call('cuecast_get_recording', { recordingId: 'rec-1' });
    expect(textOf(got)).toContain('"label": "Open settings"');
  });

  it('turns client errors into instructions', async () => {
    const b = await connectBrowser();
    expect(textOf(await call('cuecast_add_marker', { label: 'x' }))).toContain(
      'cuecast_start_recording first',
    );
    expect(textOf(await call('cuecast_get_recording', { recordingId: 'nope' }))).toContain(
      'cuecast_list_recordings',
    );
    expect(textOf(await call('cuecast_create_share_link', { recordingId: 'rec-1' }))).toContain(
      'signed-in account',
    );
    b.signedIn = true;
    expect(textOf(await call('cuecast_create_share_link', { recordingId: 'rec-1' }))).toContain(
      '/v/AbCdEfGh12345678',
    );
  });

  it('validates tool input', async () => {
    await connectBrowser();
    const r = await call('cuecast_start_recording', { source: 'webcam' });
    expect(r.isError).toBe(true);
  });
});
